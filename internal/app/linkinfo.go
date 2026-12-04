package app

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"
)

// ---------- link preview: can a page be framed? + title / description / image ----------

var reserved4 = mustCIDRs("0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "198.18.0.0/15",
	"198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4", "255.255.255.255/32")
var reserved6 = mustCIDRs("::/128", "64:ff9b:1::/48", "100::/64", "2001::/23", "2001:db8::/32", "fc00::/7", "fec0::/10")

func mustCIDRs(ss ...string) []*net.IPNet {
	var out []*net.IPNet
	for _, s := range ss {
		_, n, err := net.ParseCIDR(s)
		if err == nil {
			out = append(out, n)
		}
	}
	return out
}

// notPublic: private, loopback, link-local, multicast or reserved.
func notPublic(ip net.IP) bool {
	if ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsMulticast() || ip.IsUnspecified() || ip.IsInterfaceLocalMulticast() {
		return true
	}
	nets := reserved6
	if ip.To4() != nil {
		nets = reserved4
	}
	for _, n := range nets {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

func lookupIPs(ctx context.Context, host string) ([]net.IP, error) {
	if ip := net.ParseIP(strings.Trim(host, "[]")); ip != nil {
		return []net.IP{ip}, nil
	}
	addrs, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	ips := make([]net.IP, len(addrs))
	for i, a := range addrs {
		ips[i] = a.IP
	}
	return ips, nil
}

// ---------- proxy: the service starts without the user's shell env ----------

var (
	proxyMu   sync.Mutex
	proxyT    time.Time
	proxyURLs = map[string]*url.URL{}
)

// macSystemProxy: HTTP/HTTPS proxy from System Settings (what Python's urllib also reads).
func macSystemProxy() map[string]string {
	out := map[string]string{}
	if !IsMac {
		return out
	}
	b, err := exec.Command("scutil", "--proxy").Output()
	if err != nil {
		return out
	}
	kv := map[string]string{}
	sc := bufio.NewScanner(strings.NewReader(string(b)))
	for sc.Scan() {
		if k, v, ok := strings.Cut(sc.Text(), " : "); ok {
			kv[strings.TrimSpace(k)] = strings.TrimSpace(v)
		}
	}
	for _, p := range []string{"HTTP", "HTTPS"} {
		if kv[p+"Enable"] == "1" && kv[p+"Proxy"] != "" {
			out[strings.ToLower(p)] = "http://" + kv[p+"Proxy"] + ":" + kv[p+"Port"]
		}
	}
	return out
}

// proxyFor: proxy URL for a public request (shell env first, then macOS settings; cached 60 s).
func proxyFor(r *http.Request) (*url.URL, error) {
	proxyMu.Lock()
	defer proxyMu.Unlock()
	if time.Since(proxyT) > time.Minute {
		proxyURLs = map[string]*url.URL{}
		env := shellProxyEnv()
		pick := func(keys ...string) string {
			for _, k := range keys {
				if env[k] != "" {
					return env[k]
				}
			}
			return ""
		}
		got := map[string]string{"http": pick("http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"),
			"https": pick("https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY")}
		if got["http"] == "" && got["https"] == "" {
			got = macSystemProxy()
		}
		for k, v := range got {
			if v == "" {
				continue
			}
			if !strings.Contains(v, "://") {
				v = "http://" + v
			}
			if u, err := url.Parse(v); err == nil {
				proxyURLs[k] = u
			}
		}
		proxyT = time.Now()
	}
	return proxyURLs[r.URL.Scheme], nil
}

var (
	titleTagRx = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	frameAncRx = regexp.MustCompile(`frame-ancestors([^;]*)`)
	metaRxs    = sync.Map{}
)

func metaRx(name string) [2]*regexp.Regexp {
	if v, ok := metaRxs.Load(name); ok {
		return v.([2]*regexp.Regexp)
	}
	q := regexp.QuoteMeta(name)
	r := [2]*regexp.Regexp{
		regexp.MustCompile(`(?i)<meta[^>]+(?:property|name)=["']` + q + `["'][^>]*content=["']([^"']*)`),
		regexp.MustCompile(`(?i)<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']` + q + `["']`),
	}
	metaRxs.Store(name, r)
	return r
}

func pageMeta(page string, names ...string) string {
	for _, n := range names {
		for _, rx := range metaRx(n) {
			if m := rx.FindStringSubmatch(page); m != nil {
				return strings.TrimSpace(html.UnescapeString(m[1]))
			}
		}
	}
	return ""
}

var errPrivate = errors.New("private address")

// linkInfo: can this page be shown in an iframe? Plus title/description/image for a preview
// card when it can't. Public hosts get the full check + preview data. Loopback gets a
// headers-only check (no page content returned). Other LAN/reserved addresses are not checked.
func linkInfo(raw string) map[string]any {
	info := map[string]any{"url": raw, "embeddable": false}
	pu, err := url.Parse(raw)
	if err != nil || (pu.Scheme != "http" && pu.Scheme != "https") || pu.Hostname() == "" {
		return info
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	ips, err := lookupIPs(ctx, pu.Hostname())
	if err != nil || len(ips) == 0 {
		info["unreachable"] = true
		return info
	}
	local := true
	for _, ip := range ips {
		local = local && ip.IsLoopback()
	}
	if !local {
		for _, ip := range ips {
			if notPublic(ip) {
				info["private"] = true
				return info
			}
		}
	}
	info["site"] = pu.Hostname()
	tr := &http.Transport{Proxy: proxyFor, TLSHandshakeTimeout: 6 * time.Second, ResponseHeaderTimeout: 6 * time.Second}
	if local {
		tr.Proxy = nil // local URLs must never go through a proxy
	}
	client := &http.Client{Transport: tr, Timeout: 10 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("too many redirects")
			}
			// a public page must not redirect us into the LAN (and local stays local)
			ips, err := lookupIPs(req.Context(), req.URL.Hostname())
			if err != nil {
				return err
			}
			for _, ip := range ips {
				if (local && !ip.IsLoopback()) || (!local && notPublic(ip)) {
					return errPrivate
				}
			}
			return nil
		}}
	req, _ := http.NewRequestWithContext(ctx, "GET", raw, nil)
	req.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh) claude-perfect-ui")
	req.Header.Set("Accept", "text/html,*/*;q=0.8")
	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(err, errPrivate) {
			info["private"] = true
			return info
		}
		info["unreachable"] = true
		msg := err.Error()
		var ue *url.Error
		if errors.As(err, &ue) {
			msg = ue.Err.Error()
		}
		info["error"] = runeCut(msg, 200)
		return info
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 { // server answered, with an error status
		info["error"] = runeCut(fmt.Sprintf("HTTP Error %d: %s", resp.StatusCode, http.StatusText(resp.StatusCode)), 200)
		return info
	}
	h := resp.Header
	xfo := strings.ToLower(h.Get("X-Frame-Options"))
	csp := strings.ToLower(h.Get("Content-Security-Policy"))
	fa := frameAncRx.FindStringSubmatch(csp)
	info["embeddable"] = !(xfo != "" || (fa != nil && !strings.Contains(fa[1], "*")))
	if local { // headers only for local services
		return info
	}
	if strings.Contains(h.Get("Content-Type"), "html") {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 400_000))
		page := strings.ToValidUTF8(string(b), "�")
		title := pageMeta(page, "og:title", "twitter:title")
		if title == "" {
			if t := titleTagRx.FindStringSubmatch(page); t != nil {
				title = strings.TrimSpace(html.UnescapeString(t[1]))
			}
		}
		info["title"] = title
		info["desc"] = runeCut(pageMeta(page, "og:description", "description", "twitter:description"), 400)
		if img := pageMeta(page, "og:image", "twitter:image"); img != "" {
			if u, err := resp.Request.URL.Parse(img); err == nil {
				info["image"] = u.String()
			}
		}
		info["siteName"] = pageMeta(page, "og:site_name")
	}
	return info
}

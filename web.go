// Package claudeperfectui holds the viewer's web files (index.html, css, js, icons),
// built into the claude-perfect-ui program so it needs nothing else on disk.
package claudeperfectui

import "embed"

//go:embed index.html config.json css js assets/favicon-32.png assets/favicon.svg assets/logo.svg
var Web embed.FS

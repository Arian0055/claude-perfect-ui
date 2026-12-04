import Cocoa

// Draw a 1024x1024 icon: Claude-style "spark" on warm bg. Save PNG.
let size = 1024
let rect = NSRect(x: 0, y: 0, width: size, height: size)
let img = NSImage(size: rect.size)
img.lockFocus()
let ctx = NSGraphicsContext.current!.cgContext

// Rounded-rect background with vertical gradient (Claude warm orange).
let radius: CGFloat = 230
let bgPath = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
bgPath.addClip()
let colors = [
    NSColor(calibratedRed: 0.87, green: 0.42, blue: 0.26, alpha: 1).cgColor, // top
    NSColor(calibratedRed: 0.76, green: 0.31, blue: 0.20, alpha: 1).cgColor  // bottom
]
let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                      colors: colors as CFArray,
                      locations: [0, 1])!
ctx.drawLinearGradient(grad,
                       start: CGPoint(x: 0, y: size),
                       end: CGPoint(x: 0, y: 0),
                       options: [])

// Claude "sunburst" mark: radial spokes from center.
let cx = CGFloat(size) / 2
let cy = CGFloat(size) / 2
let spokes = 12
let inner: CGFloat = 70     // gap at center
let outer: CGFloat = 300    // spoke length
let lineW: CGFloat = 46

ctx.setStrokeColor(NSColor(calibratedWhite: 0.98, alpha: 1).cgColor)
ctx.setLineWidth(lineW)
ctx.setLineCap(.round)

for i in 0..<spokes {
    let a = (CGFloat(i) / CGFloat(spokes)) * 2 * .pi
    let x1 = cx + cos(a) * inner
    let y1 = cy + sin(a) * inner
    let x2 = cx + cos(a) * outer
    let y2 = cy + sin(a) * outer
    ctx.move(to: CGPoint(x: x1, y: y1))
    ctx.addLine(to: CGPoint(x: x2, y: y2))
}
ctx.strokePath()

img.unlockFocus()

// Write PNG.
guard let tiff = img.tiffRepresentation,
      let rep = NSBitmapImageRep(data: tiff),
      let png = rep.representation(using: .png, properties: [:]) else {
    FileHandle.standardError.write("png encode failed\n".data(using: .utf8)!)
    exit(1)
}
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon-1024.png"
try! png.write(to: URL(fileURLWithPath: out))
print("wrote \(out)")

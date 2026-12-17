import AppKit

// Seraphim 工具箱系统吸管辅助程序。
//
// 调用 macOS 自带的 NSColorSampler 进入系统吸管取色（退出吸管即取消）。
// 成功时向 stdout 打印一行 JSON：{"r":..,"g":..,"b":..,"a":..,"hex":"#RRGGBB"}
// 取消或超时打印 {"cancelled":true}。

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.activate(ignoringOtherApps: true)

let sampler = NSColorSampler()
var picked: NSColor?
var finished = false
sampler.show { color in
    picked = color
    finished = true
}

let deadline = Date().addingTimeInterval(180)
while !finished && Date() < deadline {
    RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05))
}

if let color = picked?.usingColorSpace(.sRGB) {
    let r = Int((color.redComponent * 255).rounded())
    let g = Int((color.greenComponent * 255).rounded())
    let b = Int((color.blueComponent * 255).rounded())
    let a = Int((color.alphaComponent * 255).rounded())
    let hex = String(format: "#%02X%02X%02X", r, g, b)
    print("{\"r\":\(r),\"g\":\(g),\"b\":\(b),\"a\":\(a),\"hex\":\"\(hex)\"}")
} else {
    print("{\"cancelled\":true}")
}

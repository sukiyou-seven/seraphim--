import Foundation
import CoreGraphics
import ImageIO

// Seraphim 工具箱图片辅助程序。
//
// 主进程只负责 Electron nativeImage 能直接处理的 PNG / JPEG；WebP、HEIC、AVIF 等
// 格式的编码，以及「按目标体积压缩」由这个 helper 用 ImageIO 完成。
//
// 用法：
//   image-helper encode <输入> <输出> <格式> <质量 1-100> <长边上限 0=不限> <背景 #hex|none>
//   image-helper compress <输入> <输出> <格式> <quality|target> <质量 1-100> <目标字节> <长边上限> <背景>
//
// 成功时向 stdout 打印一行 JSON：{"width":..,"height":..,"bytes":..,"quality":..,"reached":true,"format":"webp"}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

func number(_ text: String, _ fallback: Double) -> Double {
    return Double(text) ?? fallback
}

func identifier(for format: String) -> CFString {
    switch format.lowercased() {
    case "png": return "public.png" as CFString
    case "jpeg", "jpg": return "public.jpeg" as CFString
    case "webp": return "org.webmproject.webp" as CFString
    case "heic": return "public.heic" as CFString
    case "avif": return "public.avif" as CFString
    case "tiff": return "public.tiff" as CFString
    case "gif": return "com.compuserve.gif" as CFString
    case "bmp": return "com.microsoft.bmp" as CFString
    default: return "public.png" as CFString
    }
}

func isLossy(_ format: String) -> Bool {
    return ["jpeg", "jpg", "webp", "heic", "avif"].contains(format.lowercased())
}

func supportsAlpha(_ format: String) -> Bool {
    return !["jpeg", "jpg", "bmp", "heic", "avif"].contains(format.lowercased())
}

func loadImage(_ path: String) -> CGImage {
    let url = URL(fileURLWithPath: path)
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        fail("无法读取输入图片：\(path)")
    }
    return image
}

func parseColor(_ hex: String?) -> (CGFloat, CGFloat, CGFloat)? {
    guard let raw = hex else { return nil }
    var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.hasPrefix("#") { text.removeFirst() }
    if text.count == 3 { text = text.map { "\($0)\($0)" }.joined() }
    guard text.count == 6, let value = UInt32(text, radix: 16) else { return nil }
    return (
        CGFloat((value >> 16) & 0xff) / 255,
        CGFloat((value >> 8) & 0xff) / 255,
        CGFloat(value & 0xff) / 255
    )
}

func makeContext(width: Int, height: Int) -> CGContext? {
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    return CGContext(
        data: nil,
        width: max(1, width),
        height: max(1, height),
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )
}

/// 把透明区域铺到指定背景上；目标格式不支持 alpha 且没给背景时默认铺白。
func flatten(_ image: CGImage, background: String?, format: String) -> CGImage {
    let color = parseColor(background)
    let needsFill = color != nil || !supportsAlpha(format)
    guard needsFill else { return image }
    let fill = color ?? (1, 1, 1)
    guard let ctx = makeContext(width: image.width, height: image.height) else { return image }
    ctx.setFillColor(red: fill.0, green: fill.1, blue: fill.2, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: image.width, height: image.height))
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    return ctx.makeImage() ?? image
}

func resized(_ image: CGImage, maxDimension: Int) -> CGImage {
    guard maxDimension > 0 else { return image }
    let longest = max(image.width, image.height)
    guard longest > maxDimension else { return image }
    let factor = Double(maxDimension) / Double(longest)
    return scaled(image, factor: factor)
}

func scaled(_ image: CGImage, factor: Double) -> CGImage {
    let width = max(1, Int((Double(image.width) * factor).rounded()))
    let height = max(1, Int((Double(image.height) * factor).rounded()))
    guard let ctx = makeContext(width: width, height: height) else { return image }
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return ctx.makeImage() ?? image
}

/// 编码到 path，返回写入的字节数；失败返回 nil。
func encode(_ image: CGImage, format: String, quality: Double, path: String) -> Int? {
    let url = URL(fileURLWithPath: path)
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, identifier(for: format), 1, nil) else {
        return nil
    }
    var props: [CFString: Any] = [:]
    if isLossy(format) {
        props[kCGImageDestinationLossyCompressionQuality] = max(0.0, min(1.0, quality))
    }
    CGImageDestinationAddImage(dest, image, props as CFDictionary)
    guard CGImageDestinationFinalize(dest) else { return nil }
    let data = (try? Data(contentsOf: url)) ?? Data()
    return data.count
}

func emit(width: Int, height: Int, bytes: Int, quality: Double, reached: Bool, format: String) {
    let q = (quality * 100).rounded() / 100
    print("{\"width\":\(width),\"height\":\(height),\"bytes\":\(bytes),\"quality\":\(q),\"reached\":\(reached ? "true" : "false"),\"format\":\"\(format)\"}")
}

/// 有损格式按目标体积二分质量。
func compressLossy(base: CGImage, format: String, quality: Double, target: Int, output: String) {
    if target <= 0 {
        guard let bytes = encode(base, format: format, quality: quality, path: output) else {
            fail("当前系统无法编码为 \(format.uppercased())")
        }
        emit(width: base.width, height: base.height, bytes: bytes, quality: quality, reached: true, format: format)
        return
    }
    var low = 0.01
    var high = 1.0
    var best: (quality: Double, bytes: Int)?
    var smallest: (quality: Double, bytes: Int)?
    for _ in 0..<11 {
        let mid = (low + high) / 2
        guard let bytes = encode(base, format: format, quality: mid, path: output) else {
            fail("当前系统无法编码为 \(format.uppercased())")
        }
        if smallest == nil || bytes < smallest!.bytes { smallest = (mid, bytes) }
        if bytes <= target {
            best = (mid, bytes)
            low = mid
        } else {
            high = mid
        }
        if high - low < 0.01 { break }
    }
    let chosen = best ?? smallest!
    guard let finalBytes = encode(base, format: format, quality: chosen.quality, path: output) else {
        fail("当前系统无法编码为 \(format.uppercased())")
    }
    emit(width: base.width, height: base.height, bytes: finalBytes, quality: chosen.quality, reached: best != nil, format: format)
}

/// 无损格式（PNG / TIFF / BMP / GIF）按目标体积二分最长边缩放比例。
func compressLossless(base: CGImage, format: String, target: Int, output: String) {
    guard let fullBytes = encode(base, format: format, quality: 1, path: output) else {
        fail("当前系统无法编码为 \(format.uppercased())")
    }
    if target <= 0 || fullBytes <= target {
        emit(width: base.width, height: base.height, bytes: fullBytes, quality: 1, reached: true, format: format)
        return
    }
    var low = 0.02
    var high = 1.0
    var best: (factor: Double, bytes: Int)?
    var smallest: (factor: Double, bytes: Int)?
    for _ in 0..<10 {
        let mid = (low + high) / 2
        let candidate = scaled(base, factor: mid)
        guard let bytes = encode(candidate, format: format, quality: 1, path: output) else {
            fail("当前系统无法编码为 \(format.uppercased())")
        }
        if smallest == nil || bytes < smallest!.bytes { smallest = (mid, bytes) }
        if bytes <= target {
            best = (mid, bytes)
            low = mid
        } else {
            high = mid
        }
    }
    let chosen = best ?? smallest!
    let finalImage = scaled(base, factor: chosen.factor)
    guard let finalBytes = encode(finalImage, format: format, quality: 1, path: output) else {
        fail("当前系统无法编码为 \(format.uppercased())")
    }
    emit(width: finalImage.width, height: finalImage.height, bytes: finalBytes, quality: 1, reached: best != nil, format: format)
}

let args = CommandLine.arguments
guard args.count >= 2 else {
    fail("usage: image-helper encode|compress ...")
}

switch args[1] {
case "encode":
    guard args.count >= 8 else { fail("encode 参数不足") }
    let input = args[2]
    let output = args[3]
    let format = args[4].lowercased()
    let quality = max(0.01, min(1.0, number(args[5], 85) / 100))
    let maxDimension = Int(number(args[6], 0))
    let background = args[7] == "none" ? nil : args[7]
    var image = resized(loadImage(input), maxDimension: maxDimension)
    image = flatten(image, background: background, format: format)
    guard let bytes = encode(image, format: format, quality: isLossy(format) ? quality : 1, path: output) else {
        fail("当前系统无法编码为 \(format.uppercased())")
    }
    emit(width: image.width, height: image.height, bytes: bytes, quality: isLossy(format) ? quality : 1, reached: true, format: format)

case "compress":
    guard args.count >= 10 else { fail("compress 参数不足") }
    let input = args[2]
    let output = args[3]
    let format = args[4].lowercased()
    let mode = args[5].lowercased()
    let quality = max(0.01, min(1.0, number(args[6], 85) / 100))
    let target = Int(number(args[7], 0))
    let maxDimension = Int(number(args[8], 0))
    let background = args[9] == "none" ? nil : args[9]
    var image = resized(loadImage(input), maxDimension: maxDimension)
    image = flatten(image, background: background, format: format)
    if isLossy(format) {
        if mode == "target" {
            compressLossy(base: image, format: format, quality: quality, target: target, output: output)
        } else {
            guard let bytes = encode(image, format: format, quality: quality, path: output) else {
                fail("当前系统无法编码为 \(format.uppercased())")
            }
            emit(width: image.width, height: image.height, bytes: bytes, quality: quality, reached: true, format: format)
        }
    } else {
        if mode == "target" {
            compressLossless(base: image, format: format, target: target, output: output)
        } else {
            guard let bytes = encode(image, format: format, quality: 1, path: output) else {
                fail("当前系统无法编码为 \(format.uppercased())")
            }
            emit(width: image.width, height: image.height, bytes: bytes, quality: 1, reached: true, format: format)
        }
    }

default:
    fail("未知命令：\(args[1])")
}

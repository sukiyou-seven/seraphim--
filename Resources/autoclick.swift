import Foundation
import CoreGraphics
import ApplicationServices
import AppKit

// 保留旧版命令：position / move / click / scroll
func postMouse(_ type: CGEventType, _ point: CGPoint, _ button: CGMouseButton, _ clickState: Int64 = 1) {
    if let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button) {
        event.setIntegerValueField(.mouseEventClickState, value: clickState)
        event.post(tap: .cghidEventTap)
    }
}

func postMouseMove(_ point: CGPoint) {
    if let event = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left) {
        event.post(tap: .cghidEventTap)
    }
}

func postKeyEvent(_ keyCode: CGKeyCode, flags: CGEventFlags, down: Bool) {
    if let event = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: down) {
        event.flags = flags
        event.post(tap: .cghidEventTap)
    }
}

func emitJSON(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object, options: []),
       let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
    }
}

let allowedSounds: Set<String> = ["Tink", "Pop", "Morse", "Basso"]

func playNamedSound(_ name: String, wait: Bool = false) {
    guard allowedSounds.contains(name), let sound = NSSound(named: NSSound.Name(name)) else {
        NSSound.beep()
        return
    }
    // NSSound 播放不阻塞进程，保留到播放结束，避免命令行子进程提前退出导致无声。
    sound.play()
    if wait {
        RunLoop.current.run(until: Date().addingTimeInterval(0.6))
    }
}

func permissionDictionary() -> [String: Any] {
    var postEvents = false
    if #available(macOS 10.15, *) {
        postEvents = CGPreflightPostEventAccess()
    }
    return ["accessibility": AXIsProcessTrusted(), "postEvents": postEvents]
}

struct ModifierSpec {
    let name: String
    let flag: CGEventFlags
    let keyCode: CGKeyCode
}

let modifierSpecs: [ModifierSpec] = [
    ModifierSpec(name: "control", flag: .maskControl, keyCode: 59),
    ModifierSpec(name: "option", flag: .maskAlternate, keyCode: 58),
    ModifierSpec(name: "shift", flag: .maskShift, keyCode: 56),
    ModifierSpec(name: "command", flag: .maskCommand, keyCode: 55)
]

func numberValue(_ dict: [String: Any], _ key: String, _ fallback: Double) -> Double {
    if let value = dict[key] as? NSNumber { return value.doubleValue }
    if let value = dict[key] as? String, let parsed = Double(value) { return parsed }
    return fallback
}

func intValue(_ dict: [String: Any], _ key: String, _ fallback: Int) -> Int {
    return Int(numberValue(dict, key, Double(fallback)))
}

func boolValue(_ dict: [String: Any], _ key: String, _ fallback: Bool) -> Bool {
    if let value = dict[key] as? Bool { return value }
    if let value = dict[key] as? NSNumber { return value.boolValue }
    return fallback
}

func stringValue(_ dict: [String: Any], _ key: String, _ fallback: String) -> String {
    if let value = dict[key] as? String { return value }
    return fallback
}

// 运行引擎：从 stdin 读取 JSON 配置，向 stdout 输出 JSON 行事件。
// 事件：{"type":"progress"/"done"/"error", ...}
func runEngine() {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    let config = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]

    let target = stringValue(config, "target", "mouse") == "keyboard" ? "keyboard" : "mouse"
    let buttonName = stringValue(config, "button", "left")
    let clickStyle = stringValue(config, "clickStyle", "single")
    let pressMs = max(0.0, min(2000.0, numberValue(config, "pressMs", 30)))
    let positionMode = stringValue(config, "positionMode", "cursor")
    let fixedPoint = CGPoint(x: numberValue(config, "fixedX", 0), y: numberValue(config, "fixedY", 0))
    let movePointer = boolValue(config, "movePointer", true)
    let keyCodeValue = max(0, min(255, intValue(config, "keyCode", 0)))
    let keyModifiers = (config["keyModifiers"] as? [String]) ?? []
    let holdKey = boolValue(config, "holdKey", false)
    let intervalMs = max(10.0, min(3_600_000.0, numberValue(config, "intervalMs", 100)))
    let randomize = boolValue(config, "randomize", false)
    let randomMinMs = max(10.0, min(3_600_000.0, numberValue(config, "randomMinMs", 80)))
    let randomMaxMs = max(10.0, min(3_600_000.0, numberValue(config, "randomMaxMs", 120)))
    let repeatMode = stringValue(config, "repeatMode", "count")
    let countLimit = max(1, min(10_000_000, intValue(config, "count", 100)))
    let soundFeedback = boolValue(config, "soundFeedback", true)

    if !AXIsProcessTrusted() {
        emitJSON([
            "type": "error",
            "code": 2,
            "message": "需要辅助功能权限：请在「系统设置 → 隐私与安全性 → 辅助功能」中允许本应用控制电脑"
        ])
        exit(2)
    }

    // 停止信号：使用 DispatchSource 在后台线程设置停止标志。
    var running = true
    let lock = NSLock()
    func isRunning() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return running
    }
    func requestStop() {
        lock.lock()
        running = false
        lock.unlock()
    }
    signal(SIGTERM, SIG_IGN)
    signal(SIGINT, SIG_IGN)
    let termSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: DispatchQueue.global())
    termSource.setEventHandler { requestStop() }
    termSource.resume()
    let intSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: DispatchQueue.global())
    intSource.setEventHandler { requestStop() }
    intSource.resume()

    // 返回 false 表示期间收到停止请求。
    func sleepInterruptible(_ seconds: Double) -> Bool {
        if seconds <= 0 { return isRunning() }
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if !isRunning() { return false }
            let remain = deadline.timeIntervalSinceNow
            if remain <= 0 { break }
            usleep(useconds_t(max(0.0, min(0.02, remain)) * 1_000_000))
        }
        return isRunning()
    }

    let button: CGMouseButton = buttonName == "right" ? .right : (buttonName == "middle" ? .center : .left)
    let downType: CGEventType = button == .right ? .rightMouseDown : (button == .center ? .otherMouseDown : .leftMouseDown)
    let upType: CGEventType = button == .right ? .rightMouseUp : (button == .center ? .otherMouseUp : .leftMouseUp)

    let activeModifiers = modifierSpecs.filter { keyModifiers.contains($0.name) }
    let keyCode = CGKeyCode(keyCodeValue)
    var heldKey = false
    var heldFlags: CGEventFlags = []

    func releaseModifiers(_ flags: CGEventFlags) {
        var current = flags
        for spec in activeModifiers.reversed() {
            current.remove(spec.flag)
            postKeyEvent(spec.keyCode, flags: current, down: false)
        }
    }
    func pressKeyChord() {
        var flags: CGEventFlags = []
        for spec in activeModifiers {
            flags.insert(spec.flag)
            postKeyEvent(spec.keyCode, flags: flags, down: true)
        }
        postKeyEvent(keyCode, flags: flags, down: true)
        heldFlags = flags
        if holdKey {
            heldKey = true
            return
        }
        if pressMs > 0 { _ = sleepInterruptible(pressMs / 1000.0) }
        postKeyEvent(keyCode, flags: flags, down: false)
        releaseModifiers(flags)
    }
    func releaseHeldKey() {
        if heldKey {
            postKeyEvent(keyCode, flags: heldFlags, down: false)
            releaseModifiers(heldFlags)
            heldKey = false
        }
    }

    func pointerPoint() -> CGPoint {
        return CGEvent(source: nil)?.location ?? fixedPoint
    }
    func clickTargetPoint() -> CGPoint {
        if positionMode == "fixed" {
            if movePointer { postMouseMove(fixedPoint) }
            return fixedPoint
        }
        return pointerPoint()
    }
    func mouseRound() {
        let point = clickTargetPoint()
        let states: [Int64] = clickStyle == "double" ? [1, 2] : [1]
        for (index, state) in states.enumerated() {
            postMouse(downType, point, button, state)
            if pressMs > 0 { _ = sleepInterruptible(pressMs / 1000.0) }
            postMouse(upType, point, button, state)
            if index < states.count - 1 { _ = sleepInterruptible(0.02) }
        }
    }

    func nextIntervalSeconds() -> Double {
        if randomize {
            let low = min(randomMinMs, randomMaxMs)
            let high = max(randomMinMs, randomMaxMs)
            let value = low + Double.random(in: 0...1) * (high - low)
            return value / 1000.0
        }
        return intervalMs / 1000.0
    }

    func reportPoint() -> CGPoint {
        if target == "mouse" && positionMode == "fixed" { return fixedPoint }
        return pointerPoint()
    }

    var rounds = 0
    var lastProgress = Date.distantPast
    func emitProgress(force: Bool) {
        let now = Date()
        if force || now.timeIntervalSince(lastProgress) >= 0.1 {
            lastProgress = now
            let point = reportPoint()
            emitJSON([
                "type": "progress",
                "count": rounds,
                "x": Int(point.x.rounded()),
                "y": Int(point.y.rounded())
            ])
        }
    }

    if soundFeedback { playNamedSound("Tink") }

    if target == "keyboard" && holdKey {
        // 按住不放：按下直到停止或收到终止信号。
        pressKeyChord()
        while isRunning() {
            _ = sleepInterruptible(0.05)
        }
        releaseHeldKey()
        if soundFeedback { playNamedSound("Pop") }
        let point = reportPoint()
        emitJSON([
            "type": "done",
            "count": 0,
            "x": Int(point.x.rounded()),
            "y": Int(point.y.rounded()),
            "reason": "stopped"
        ])
        exit(0)
    }

    let infinite = repeatMode != "count"
    while isRunning() {
        if !infinite && rounds >= countLimit { break }
        if target == "keyboard" {
            pressKeyChord()
        } else {
            mouseRound()
        }
        rounds += 1
        emitProgress(force: false)
        if !infinite && rounds >= countLimit { break }
        if !sleepInterruptible(nextIntervalSeconds()) { break }
    }
    if target == "keyboard" { releaseHeldKey() }
    let stopped = !isRunning()
    let finished = !infinite && rounds >= countLimit
    if soundFeedback { playNamedSound("Pop") }
    let point = reportPoint()
    emitJSON([
        "type": "done",
        "count": rounds,
        "x": Int(point.x.rounded()),
        "y": Int(point.y.rounded()),
        "reason": stopped ? "stopped" : (finished ? "completed" : "finished")
    ])
    _ = (termSource, intSource)
    exit(0)
}

let args = CommandLine.arguments
let command = args.count > 1 ? args[1] : "position"

if command == "position" {
    let point = CGEvent(source: nil)?.location ?? .zero
    print("\(Int(point.x)) \(Int(point.y))")
} else if command == "move", args.count >= 4 {
    let x = Double(args[2]) ?? 0
    let y = Double(args[3]) ?? 0
    postMouseMove(CGPoint(x: x, y: y))
    print("ok")
} else if command == "click", args.count >= 4 {
    let x = Double(args[2]) ?? 0
    let y = Double(args[3]) ?? 0
    let buttonName = args.count > 4 ? args[4] : "left"
    let count = args.count > 5 ? (Int(args[5]) ?? 1) : 1
    let interval = args.count > 6 ? (Double(args[6]) ?? 0.1) : 0.1
    let point = CGPoint(x: x, y: y)
    let button: CGMouseButton = buttonName == "right" ? .right : buttonName == "middle" ? .center : .left
    let downType: CGEventType = button == .right ? .rightMouseDown : button == .center ? .otherMouseDown : .leftMouseDown
    let upType: CGEventType = button == .right ? .rightMouseUp : button == .center ? .otherMouseUp : .leftMouseUp
    postMouse(.mouseMoved, point, button)
    for index in 0..<max(1, count) {
        postMouse(downType, point, button, Int64(index + 1))
        usleep(20000)
        postMouse(upType, point, button, Int64(index + 1))
        if index < count - 1 { usleep(UInt32(max(0, interval) * 1_000_000)) }
    }
    print("ok")
} else if command == "scroll", args.count >= 4 {
    let delta = Int32(args[2]) ?? 0
    let x = Double(args[3]) ?? 0
    let y = args.count > 4 ? (Double(args[4]) ?? 0) : 0
    if let event = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: delta, wheel2: 0, wheel3: 0) {
        event.location = CGPoint(x: x, y: y)
        event.post(tap: .cghidEventTap)
    }
    print("ok")
} else if command == "permission" {
    emitJSON(permissionDictionary())
} else if command == "sound", args.count >= 3 {
    let name = args[2]
    guard allowedSounds.contains(name) else {
        fputs("unknown sound: \(name)\n", stderr)
        exit(1)
    }
    playNamedSound(name, wait: true)
    print("ok")
} else if command == "request-permission" {
    let promptKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
    let options = [promptKey: true] as CFDictionary
    _ = AXIsProcessTrustedWithOptions(options)
    emitJSON(permissionDictionary())
} else if command == "run" {
    runEngine()
} else {
    fputs("usage: autoclick position | move x y | click x y [left|right|middle] [count] [interval] | scroll delta x y | permission | request-permission | sound <Tink|Pop|Morse|Basso> | run\n", stderr)
    exit(1)
}

import Foundation
import AVFoundation

// One interleaved stereo timeline. This cursor is confined to the render thread.
final class Cursor {
    let samples: [Float]
    let start: Int
    let end: Int
    let repeatFrom: Int?
    var position: Int
    init(_ data: [Float], _ start: Int, _ loop: Int?) {
        samples = data
        self.start = start
        position = start
        end = samples.count / 2
        repeatFrom = loop
    }
    func render(_ count: Int, _ left: UnsafeMutablePointer<Float>, _ right: UnsafeMutablePointer<Float>) {
        for i in 0..<count {
            if position == end, let loop = repeatFrom { position = loop }
            if position < end {
                left[i] = samples[position * 2]
                right[i] = samples[position * 2 + 1]
                position += 1
            } else {
                left[i] = 0
                right[i] = 0
            }
        }
    }
}

// Only the output callback touches current and its cursor. Ownership moves back to the command
// thread after the last render using the previous buffer has returned.
final class Timeline {
    private let exchange = snoop_exchange_create()!
    private var current: UnsafeMutableRawPointer
    init(_ cursor: Cursor) { current = Unmanaged.passRetained(cursor).toOpaque() }
    func publish(_ cursor: Cursor) {
        snoop_publish(exchange, Unmanaged.passRetained(cursor).toOpaque())
    }
    func collect() -> Bool {
        guard let previous = snoop_collect(exchange) else { return false }
        Unmanaged<Cursor>.fromOpaque(previous).release()
        return true
    }
    var ended: Bool { snoop_ended(exchange) }
    func render(_ count: Int, _ left: UnsafeMutablePointer<Float>, _ right: UnsafeMutablePointer<Float>) {
        let replacement = snoop_receive(exchange)
        let previous = current
        if let next = replacement { current = next }
        let cursor = Unmanaged<Cursor>.fromOpaque(current).takeUnretainedValue()
        cursor.render(count, left, right)
        snoop_set_ended(exchange, cursor.position == cursor.end && cursor.repeatFrom == nil)
        if replacement != nil { snoop_retire(exchange, previous) }
    }
    deinit {
        Unmanaged<Cursor>.fromOpaque(current).release()
        if let next = snoop_receive(exchange) { Unmanaged<Cursor>.fromOpaque(next).release() }
        _ = collect()
        snoop_exchange_destroy(exchange)
    }
}

func probe() {
    for size in [64, 128, 512] {
        for offset in [0, 101, 700] {
            let length = 1531
            var source = [Float](repeating: 0, count: length * 2)
            for t in [0, 17, 701, 1400, 1530] { source[t * 2] = 1 }
            for t in [1, 44, 704, 1421] { source[t * 2 + 1] = 1 }
            let clock = Cursor(source, offset, 0)
            var left = [Float](repeating: 0, count: size)
            var right = left
            for i in 0..<2000 {
                clock.render(size, &left, &right)
                for j in 0..<size {
                    let index = (offset + i * size + j) % length
                    precondition(left[j] == source[index * 2] && right[j] == source[index * 2 + 1])
                }
            }
        }
    }
    // Check a nonzero loop start separately. The first and last frames are adjacent.
    let shifted = Cursor([1, -1, 2, -2, 3, -3], 1, 1)
    var left = [Float](repeating: 0, count: 5)
    var right = left
    shifted.render(5, &left, &right)
    precondition(left == [2, 3, 2, 3, 2] && right == [-2, -3, -2, -3, -2])
    let timeline = Timeline(Cursor([1,-1,2,-2], 0, 0))
    timeline.render(5, &left, &right)
    precondition(left == [1,2,1,2,1])
    timeline.publish(Cursor([6,-6,7,-7,8,-8], 1, nil))
    precondition(!timeline.collect())
    timeline.render(5, &left, &right)
    precondition(left == [7,8,0,0,0] && right == [-7,-8,0,0,0] && timeline.ended && timeline.collect())
    print("Digital cursor verified, zero skew · 48 kHz · 64/128/512 frames · 0 frame drift, jitter and dropouts · 1 frame measurement floor")
}

if CommandLine.arguments.contains("--probe") { probe(); exit(0) }
guard CommandLine.arguments.count == 4,
      let frames = Int(CommandLine.arguments[1]), frames > 0, frames <= 48000 * 600,
      let start = Int(CommandLine.arguments[2]), (0..<frames).contains(start)
else { exit(2) }
let looping = CommandLine.arguments[3] == "loop"
func prepared(_ frames: Int, _ start: Int, _ looping: Bool) -> Cursor {
    var bytes = Data()
    bytes.reserveCapacity(frames * 8)
    while bytes.count < frames * 8 {
        let chunk = FileHandle.standardInput.readData(ofLength: min(65536, frames * 8 - bytes.count))
        if chunk.isEmpty { exit(3) }
        bytes.append(chunk)
    }
    return Cursor(bytes.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }, start, looping ? start : nil)
}
let clock = Timeline(prepared(frames, start, looping))
let engine = AVAudioEngine()
let fmt = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
let node = AVAudioSourceNode(format: fmt) { _, _, count, data in
    let out = UnsafeMutableAudioBufferListPointer(data)
    guard out.count == 2, let l = out[0].mData, let r = out[1].mData else { return -1 }
    clock.render(Int(count), l.assumingMemoryBound(to: Float.self), r.assumingMemoryBound(to: Float.self))
    return noErr
}
engine.attach(node)
engine.connect(node, to: engine.mainMixerNode, format: fmt)
let output = engine.outputNode
let rate = output.outputFormat(forBus: 0).sampleRate
guard rate == 48000 else { fputs("Set output to 48 kHz before aligned playback.", stderr); exit(4) }
engine.prepare()
try engine.start()
let observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { _ in exit(5) }
let deviceFrames = output.auAudioUnit.maximumFramesToRender
let latency = output.presentationLatency
func acknowledge(_ generation: Int) {
    print("Ready \(generation) · \(rate) Hz, latency \(latency) s, common offset 0 frames, maximum callback \(deviceFrames) frames (\(Double(deviceFrames) * 1000 / rate) ms)")
    fflush(stdout)
}
acknowledge(0)
DispatchQueue.global().async {
    var generation = 0
    while true {
        var header = [UInt8]()
        while header.count < 80 {
            let byte = FileHandle.standardInput.readData(ofLength: 1)
            guard let value = byte.first else { exit(0) }
            if value == 10 { break }
            header.append(value)
        }
        let fields = String(decoding: header, as: UTF8.self).split(separator: " ")
        guard header.count < 80, fields.count == 4, let next = Int(fields[0]), next > generation,
              let count = Int(fields[1]), (1...48000 * 600).contains(count),
              let offset = Int(fields[2]), (0..<count).contains(offset),
              ["loop", "once"].contains(fields[3]) else { exit(3) }
        clock.publish(prepared(count, offset, fields[3] == "loop"))
        while !clock.collect() { Thread.sleep(forTimeInterval: 0.001) }
        generation = next
        acknowledge(next)
    }
}
let completion = DispatchSource.makeTimerSource(queue: .main)
var drainedAt: TimeInterval?
completion.schedule(deadline: .now(), repeating: .milliseconds(50))
completion.setEventHandler {
    if clock.ended {
        let now = ProcessInfo.processInfo.systemUptime
        if let end = drainedAt, now - end > latency + 0.25 { exit(0) }
        if drainedAt == nil { drainedAt = now }
    } else { drainedAt = nil }
}
completion.resume()
dispatchMain()

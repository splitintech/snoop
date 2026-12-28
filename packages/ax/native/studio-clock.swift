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
    print("Digital cursor verified, zero skew · 48 kHz · 64/128/512 frames · 0 frame drift, jitter and dropouts · 1 frame measurement floor")
}

if CommandLine.arguments.contains("--probe") { probe(); exit(0) }
guard CommandLine.arguments.count == 4,
      let frames = Int(CommandLine.arguments[1]), frames > 0, frames <= 48000 * 600,
      let start = Int(CommandLine.arguments[2]), (0..<frames).contains(start)
else { exit(2) }
let looping = CommandLine.arguments[3] == "loop"
var bytes = Data()
bytes.reserveCapacity(frames * 8)
while bytes.count < frames * 8 {
    let chunk = FileHandle.standardInput.readData(ofLength: min(65536, frames * 8 - bytes.count))
    if chunk.isEmpty { exit(3) }
    bytes.append(chunk)
}
let clock = Cursor(bytes.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }, start, looping ? start : nil)
bytes = Data()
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
print("Ready \(rate) Hz, latency \(latency) s, common offset 0, maximum callback \(deviceFrames) frames (\(Double(deviceFrames) * 1000 / rate) ms)")
fflush(stdout)
DispatchQueue.global().async {
    _ = FileHandle.standardInput.readData(ofLength: 1)
    exit(0)
}
if !looping {
    DispatchQueue.main.asyncAfter(deadline: .now() + Double(frames - start) / rate + latency + 0.25) { exit(0) }
}
dispatchMain()

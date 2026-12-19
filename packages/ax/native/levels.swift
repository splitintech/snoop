// Measure a single consenting application's output. Do not request a grant,
// subscribe to video/microphone output, persist samples, or return raw audio.
import Foundation
import AppKit
import ScreenCaptureKit
import CoreMedia
import AudioToolbox

private final class LevelMeter: NSObject, SCStreamOutput {
  var peak: Float = 0
  var sampleCount = 0
  var above = 0
  var badFormat = false

  func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .audio, buffer.isValid, let format = buffer.formatDescription,
      let desc = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee,
      desc.mFormatID == kAudioFormatLinearPCM, desc.mBitsPerChannel == 32,
      (desc.mFormatFlags & kAudioFormatFlagIsFloat) != 0 else { badFormat = true; return }
    do {
      try buffer.withAudioBufferList { list, _ in
        for item in list {
          guard let data = item.mData else { continue }
          let floats = data.assumingMemoryBound(to: Float.self)
          for i in 0..<(Int(item.mDataByteSize) / 4) {
            let value = abs(floats[i])
            guard value.isFinite else { badFormat = true; return }
            peak = max(peak, value)
            sampleCount += 1
            if value > 0.001 { above += 1 }
          }
        }
      }
    } catch { badFormat = true }
  }
}

func measureApplication(_ request: Request) async throws -> [String:Any] {
  let bundle = try string(request, "app")
  guard CGPreflightScreenCaptureAccess() else {
    throw Failure("not-trusted", "Allow Screen & System Audio Recording before measuring playback.")
  }
  let apps = NSRunningApplication.runningApplications(withBundleIdentifier: bundle)
  guard apps.count == 1, let target = apps.first else {
    throw Failure("not-running","Expected one running target application.")
  }
  let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
  guard let source = content.applications.first(where: { $0.processID == target.processIdentifier && $0.bundleIdentifier == bundle }),
        let display = content.displays.first else { throw Failure("not-found","No measurable source.") }
  let filter = SCContentFilter(display: display, including: [source], exceptingWindows: [])
  let config = SCStreamConfiguration()
  config.capturesAudio = true
  config.sampleRate = 48000
  config.channelCount = 2
  config.excludesCurrentProcessAudio = true
  let stream = SCStream(filter:filter, configuration:config, delegate:nil)
  let meter = LevelMeter()
  let queue = DispatchQueue(label:"snoop.app-level")
  try stream.addStreamOutput(meter, type:.audio, sampleHandlerQueue:queue)
  try await stream.startCapture()
  try await Task.sleep(nanoseconds: 500_000_000)
  let baseline = queue.sync { () -> Float in
    let level = meter.peak
    meter.peak = 0; meter.sampleCount = 0; meter.above = 0
    return level
  }
  guard baseline < 0.001, !queue.sync(execute: { meter.badFormat }) else {
    try await stream.stopCapture()
    throw Failure("action-failed","Stop other sound in the app and check its audio format.")
  }
  FileHandle.standardError.write(Data("SNOOP_METER_READY\n".utf8))
  // The parent closes the pipe once playback has been stopped.
  _ = await Task.detached { FileHandle.standardInput.readDataToEndOfFile().count }.value
  try await Task.sleep(nanoseconds: 200_000_000)
  try await stream.stopCapture()
  guard !target.isTerminated else { throw Failure("not-running","Application closed during playback.") }
  return try queue.sync {
    guard !meter.badFormat, meter.sampleCount > 0 else { throw Failure("action-failed","No usable application audio.") }
    return ["app":bundle, "pid":target.processIdentifier, "baselinePeak":baseline, "peak":meter.peak,
            "samples":meter.sampleCount, "aboveThreshold":meter.above]
  }
}

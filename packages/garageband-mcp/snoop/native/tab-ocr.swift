// Offline OCR for the extao15 image_tab.py port (f3d12e8b2488, MIT).
import Foundation
import Vision
import ImageIO

func recognize(_ path: String) throws -> [[String: Any]] {
  let url = URL(fileURLWithPath: path)
  guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
        let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
        let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int,
        w > 0, h > 0, w <= 16000, h <= 16000, w * h <= 40000000 else {
    throw NSError(domain: "Snoop", code: 1, userInfo: [NSLocalizedDescriptionKey: "Unreadable image or image larger than 40 megapixels."])
  }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  request.recognitionLanguages = ["en-US"]
  try VNImageRequestHandler(url: url).perform([request])
  return (request.results ?? []).compactMap { obs -> [String: Any]? in
    guard let text = obs.topCandidates(1).first else { return nil }
    return ["text": text.string, "confidence": text.confidence, "x": obs.boundingBox.minX,
            "y": 1 - obs.boundingBox.midY, "height": obs.boundingBox.height]
  }
}
do {
  guard CommandLine.arguments.count == 2 else { exit(2) }
  let rows = try recognize(CommandLine.arguments[1])
  FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: rows))
} catch {
  FileHandle.standardError.write(Data(error.localizedDescription.utf8))
  exit(1)
}

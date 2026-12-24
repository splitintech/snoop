// Optional local inference for a Mac with Apple Intelligence enabled.
// A single JSON request on stdin produces one answer. Never executes tools.
import Foundation
import FoundationModels

struct ArgumentField: Decodable {
    let name: String
    let type: String
    let optional: Bool
}

struct Request: Decodable {
    let system: String
    let prompt: String
    let names: [String]
    let regenerate: Bool?
    let argumentShape: [ArgumentField]?
}

@main struct LocalModel {
    static func main() async {
        guard #available(macOS 26, *), SystemLanguageModel.default.isAvailable else {
            FileHandle.standardError.write(Data("The on-device language model is unavailable.\n".utf8))
            exit(2)
        }
        if CommandLine.arguments.dropFirst().first == "--check" { return }
        do {
            let data = FileHandle.standardInput.readDataToEndOfFile()
            let request = try JSONDecoder().decode(Request.self, from: data)
            let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: request.system)
            #if compiler(>=6.4)
            let options = GenerationOptions(samplingMode: .greedy, maximumResponseTokens: 1024)
            #else
            let options = GenerationOptions(sampling: .greedy, maximumResponseTokens: 1024)
            #endif
            if request.names.isEmpty {
                let result = try await session.respond(to: request.prompt, options: options)
                let reply = try JSONEncoder().encode(["name": "answer", "content": result.content])
                FileHandle.standardOutput.write(reply)
                return
            }
            typealias Schema = DynamicGenerationSchema
            // A previously selected tool produced malformed JSON. Constrain the
            // second inference to field types alone. The model supplies all values.
            if request.regenerate == true, request.names.count == 1,
               let fields = request.argumentShape, (1...32).contains(fields.count) {
                let shape = try Schema(name: "Arguments", properties: fields.map { field in
                    let value: Schema
                    switch field.type {
                    case "string": value = Schema(type: String.self)
                    case "integer": value = Schema(type: Int.self)
                    case "number": value = Schema(type: Double.self)
                    case "boolean": value = Schema(type: Bool.self)
                    default: throw CocoaError(.coderInvalidValue)
                    }
                    return .init(name: field.name, schema: value, isOptional: field.optional)
                })
                let schema = try GenerationSchema(root: shape, dependencies: [])
                let result = try await session.respond(to: request.prompt, schema: schema, options: options)
                let reply = try JSONEncoder().encode(["name": request.names[0], "content": result.content.jsonString])
                FileHandle.standardOutput.write(reply)
                return
            }
            let choice = Schema(name: "Decision", properties: [
                .init(name: "name", description: "Function to call, or answer for a final answer.",
                      schema: Schema(name: "Choice", anyOf: request.names + ["answer"])),
                .init(name: "content", description: "For a function, only its arguments as one JSON object. Otherwise the exact reply text.",
                      schema: Schema(type: String.self))
            ])
            let schema = try GenerationSchema(root: choice, dependencies: [])
            let result = try await session.respond(to: request.prompt, schema: schema, options: options)
            FileHandle.standardOutput.write(Data(result.content.jsonString.utf8))
        } catch {
            FileHandle.standardError.write(Data("Local generation failed. Check model availability and prompt length.\n".utf8))
            exit(1)
        }
    }
}

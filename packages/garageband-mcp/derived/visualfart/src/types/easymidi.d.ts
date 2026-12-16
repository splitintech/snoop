// Derived from https://github.com/visualfart/garageband-mcp at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT). Reference copy for Snoop; not built yet. See THIRD_PARTY_NOTICES.md.
declare module "easymidi" {
  export class Output {
    constructor(name: string, virtual?: boolean);
    send(type: "noteon" | "noteoff", args: { note: number; velocity: number; channel: number }): void;
    send(type: "cc", args: { controller: number; value: number; channel: number }): void;
    send(type: "pitch", args: { value: number; channel: number }): void;
    close(): void;
  }
  export class Input {
    constructor(name: string, virtual?: boolean);
    close(): void;
  }
  export function getOutputs(): string[];
  export function getInputs(): string[];
}

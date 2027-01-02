// Local process admission only. Callers supply the actual socket peer, never
// forwarded headers. Keep credential floods separate from ordinary API traffic.
const limits = { login: 60, api: 180 } as const;
const maxPeers = 2048;
type Lane = keyof typeof limits;
type Window = { end: number; login: number; api: number };

export class SourceAdmission {
  private readonly peers = new Map<string, Window>();

  constructor(private readonly clock = () => performance.now()) {}

  admit(peer: string | undefined, lane: Lane): boolean {
    // An absent or unusable empty socket address shares the same bounded lane.
    const address = peer || "unknown";
    const now = this.clock();
    let current = this.peers.get(address);
    if (!current || current.end <= now) {
      if (this.peers.size >= maxPeers) {
        for (const [key, window] of this.peers) {
          if (window.end <= now) this.peers.delete(key);
        }
        if (this.peers.size >= maxPeers) return false;
      }
      current = { end: now + 60000, login: 0, api: 0 };
      this.peers.set(address, current);
    }
    if (current[lane] >= limits[lane]) return false;
    current[lane]++;
    return true;
  }
}

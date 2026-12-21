import type { ClientMessage, ServerMessage } from '../../shared/gameTypes';

/**
 * Real-time multiplayer WebSocket transport.
 * Connects directly to the built-in Node.js WebSocket server at `/ws`.
 *
 * Alternative setup note (Firebase Realtime Database):
 * If hosting purely as a static bundle without Node.js, you can swap
 * `send()` and `onMessage()` below with Firebase RTDB `ref(db, 'rooms/' + code)`
 * listeners (`onValue`, `set`, `update`, `runTransaction`) using the same
 * `RoomState`, `PlayerState`, and `HitEventPayload` types from `shared/gameTypes.ts`.
 */

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

type MessageListener = (msg: ServerMessage) => void;
type StatusListener = (status: ConnectionStatus) => void;
type LatencyListener = (latencyMs: number | null) => void;

class GameSocketClient {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private latencyMs: number | null = null;
  private messageListeners = new Set<MessageListener>();
  private statusListeners = new Set<StatusListener>();
  private latencyListeners = new Set<LatencyListener>();
  private queue: ClientMessage[] = [];
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private intentionalClose = false;

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  private setStatus(next: ConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  public onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  public onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  public onLatency(listener: LatencyListener): () => void {
    this.latencyListeners.add(listener);
    listener(this.latencyMs);
    return () => {
      this.latencyListeners.delete(listener);
    };
  }

  private setLatency(next: number | null): void {
    this.latencyMs = next;
    for (const listener of this.latencyListeners) {
      listener(next);
    }
  }

  public connect(): void {
    if (typeof window === 'undefined') return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.intentionalClose = false;
    this.setStatus('connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.setStatus('connected');
      // Flush queued messages sent right before socket opened
      while (this.queue.length > 0 && ws.readyState === WebSocket.OPEN) {
        const next = this.queue.shift()!;
        ws.send(JSON.stringify(next));
      }
      if (this.pingTimer) window.clearInterval(this.pingTimer);
      const sendPing = () => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'ping',
              clientSentAt: Date.now(),
              lastLatencyMs: this.latencyMs,
            })
          );
        }
      };
      sendPing();
      this.pingTimer = window.setInterval(sendPing, 5000);
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as ServerMessage;
        if (parsed.type === 'pong' && typeof parsed.clientSentAt === 'number') {
          const rtt = Math.max(0, Date.now() - parsed.clientSentAt);
          this.setLatency(rtt);
        }
        for (const listener of this.messageListeners) {
          listener(parsed);
        }
      } catch {
        // Ignore malformed server payload
      }
    };

    ws.onclose = () => {
      if (this.pingTimer) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.ws = null;
      this.setLatency(null);
      this.setStatus('disconnected');
      if (!this.intentionalClose && !this.reconnectTimer) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, 1600);
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect cleanly
    };
  }

  public send(message: ClientMessage): void {
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.queue.push(message);
      this.connect();
      return;
    }
    if (this.ws.readyState === WebSocket.CONNECTING) {
      this.queue.push(message);
      return;
    }
    this.ws.send(JSON.stringify(message));
  }

  public disconnect(): void {
    this.intentionalClose = true;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setStatus('disconnected');
  }
}

export const gameSocket = new GameSocketClient();

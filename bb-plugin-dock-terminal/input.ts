type Transport = { input: (input: { terminalId: string; dataBase64: string }) => Promise<unknown> };
type Listener = { error: (cause: unknown) => void; activity: () => void };
type Channel = { transport: Transport; chunks: Uint8Array[]; bytes: number; busy: boolean; scheduled: boolean; listeners: Set<Listener> };
const channels = new Map<string, Channel>();
export const attachInput = (id: string, transport: Transport, listener: Listener) => {
  const channel: Channel = channels.get(id) ?? { transport, chunks: [], bytes: 0, busy: false, scheduled: false, listeners: new Set<Listener>() };
  channels.set(id, channel);
  channel.listeners.add(listener);
  const drain = async () => {
    channel.scheduled = false;
    if (channel.busy) return;
    channel.busy = true;
    try {
      while (channel.bytes) {
        const bytes = new Uint8Array(Math.min(16384, channel.bytes));
        let offset = 0;
        while (offset < bytes.length) {
          const chunk = channel.chunks[0];
          const length = Math.min(chunk.length, bytes.length - offset);
          bytes.set(chunk.subarray(0, length), offset); offset += length;
          if (length === chunk.length) channel.chunks.shift(); else channel.chunks[0] = chunk.subarray(length);
        }
        channel.bytes -= bytes.length;
        try { await channel.transport.input({ terminalId: id, dataBase64: btoa(String.fromCharCode(...bytes)) }); }
        catch (cause) { channel.listeners.forEach((item) => item.error(cause)); }
        channel.listeners.forEach((item) => item.activity());
      }
    } finally {
      channel.busy = false;
      if (!channel.listeners.size && !channel.bytes) channels.delete(id);
    }
  };
  return {
    send: (bytes: Uint8Array) => {
      if (!bytes.length) return;
      channel.chunks.push(bytes); channel.bytes += bytes.length;
      if (!channel.busy && !channel.scheduled) { channel.scheduled = true; queueMicrotask(() => { void drain(); }); }
    },
    dispose: () => { channel.listeners.delete(listener); void drain(); },
  };
};

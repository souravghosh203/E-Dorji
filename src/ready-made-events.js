const eventName = 'e-dorji-ready-made-changed';
const channelName = 'e-dorji-ready-made';

export function notifyReadyMadeChanged() {
  window.dispatchEvent(new Event(eventName));
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage({ changedAt: Date.now() });
  channel.close();
}

export function onReadyMadeChanged(callback) {
  window.addEventListener(eventName, callback);
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channelName);
  if (channel) channel.onmessage = callback;
  return () => {
    window.removeEventListener(eventName, callback);
    channel?.close();
  };
}

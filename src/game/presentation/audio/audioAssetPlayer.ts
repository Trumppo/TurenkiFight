/** Plays one rendered effect. The buffer carries its own envelope, so only a gain is added. */
export function playAudioBuffer(
  context: Pick<BaseAudioContext, 'currentTime' | 'createBufferSource' | 'createGain'>,
  destination: AudioNode,
  buffer: AudioBuffer,
  track: (source: AudioScheduledSourceNode, ownedNodes?: readonly AudioNode[]) => void,
  when = context.currentTime,
): void {
  const source = context.createBufferSource();
  const level = context.createGain();
  source.buffer = buffer;
  source.connect(level);
  level.connect(destination);
  source.onended = () => { try { source.disconnect(); level.disconnect(); } catch { /* already disconnected */ } };
  track(source, [level]);
  source.start(when);
}

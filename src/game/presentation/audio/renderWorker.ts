/** Renders sounds off the main thread, so a 25 s song never stalls a frame. */
import { renderSound, type RenderJob } from './soundRenderer';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RenderJob>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = ({ data: job }) => {
  const samples = renderSound(job);
  scope.postMessage({ job, samples }, [samples.buffer]);
};

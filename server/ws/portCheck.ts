import { createServer } from 'node:net';

function probeListen(host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen({ host, port, exclusive: true }, () => probe.close(() => resolve()));
  });
}

/**
 * Says why a port cannot be used before a server binds it. A wildcard bind also
 * checks loopback: Windows lets another program keep 127.0.0.1, and the host's
 * own browser would reach that. `otherPort` tells how to pick another port.
 */
export async function assertPortFree(host: string, port: number, otherPort: string): Promise<void> {
  if (port === 0) return;
  for (const address of host === '0.0.0.0' ? ['127.0.0.1', host] : [host]) {
    try {
      await probeListen(address, port);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw error;
      throw new Error(
        `Port ${port} ${code === 'EADDRINUSE' ? 'is already in use' : 'is not allowed on this computer'}. ` +
        (code === 'EADDRINUSE'
          ? 'TurenkiFight may already be running in another window: use that one, or close it first. '
          : '') +
        `To use another port: ${otherPort}.`);
    }
  }
}

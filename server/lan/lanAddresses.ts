import type { NetworkInterfaceInfo } from 'node:os';

/**
 * Picks the address other computers on the LAN should open. A Windows PC often
 * carries several virtual and VPN adapters, so every candidate is kept and
 * ordered with real private LAN addresses first.
 */

export type LanAddressKind = 'lan' | 'public' | 'virtual' | 'vpn';

export type LanAddress = {
  readonly address: string;
  readonly name: string;
  readonly kind: LanAddressKind;
};

const VPN_NAME = /tailscale|zerotier|wireguard|openvpn|vpn|hamachi|^(wg|utun|tun|tap)\d/i;
const VIRTUAL_NAME = /vethernet|virtualbox|vmware|virtual|vbox|hyper-v|wsl|docker|^(veth|br-|virbr)/i;
/** VirtualBox, VMware and Hyper-V adapter prefixes; Windows names hide some of them. */
const VIRTUAL_MAC = /^(0a:00:27|00:50:56|00:15:5d)/i;
const KIND_ORDER: Readonly<Record<LanAddressKind, number>> = { lan: 0, public: 1, virtual: 2, vpn: 3 };

/** 0..2 for the RFC 1918 ranges, most typical home LAN first; null otherwise. */
function privateRank(address: string): number | null {
  const [first = 0, second = 0] = address.split('.').map(Number);
  if (first === 192 && second === 168) return 0;
  if (first === 10) return 1;
  if (first === 172 && second >= 16 && second <= 31) return 2;
  return null;
}

/** 100.64.0.0/10, used by Tailscale and carrier-grade NAT. */
function isSharedAddress(address: string): boolean {
  const [first = 0, second = 0] = address.split('.').map(Number);
  return first === 100 && second >= 64 && second <= 127;
}

function classify(address: string, name: string, mac: string): LanAddressKind {
  if (VPN_NAME.test(name) || isSharedAddress(address)) return 'vpn';
  // 192.168.56.0/24 is the VirtualBox host-only default.
  if (VIRTUAL_NAME.test(name) || VIRTUAL_MAC.test(mac) || address.startsWith('192.168.56.')) return 'virtual';
  return privateRank(address) === null ? 'public' : 'lan';
}

/** External IPv4 addresses, best LAN candidate first. */
export function lanAddressCandidates(
  interfaces: Readonly<Record<string, readonly NetworkInterfaceInfo[] | undefined>>,
): LanAddress[] {
  const candidates: LanAddress[] = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4' || entry.address.startsWith('169.254.')) continue;
      candidates.push({ address: entry.address, name, kind: classify(entry.address, name, entry.mac) });
    }
  }
  return candidates.sort((a, b) =>
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    (privateRank(a.address) ?? 3) - (privateRank(b.address) ?? 3) ||
    a.name.localeCompare(b.name) ||
    a.address.localeCompare(b.address));
}

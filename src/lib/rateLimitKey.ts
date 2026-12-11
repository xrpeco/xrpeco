const HEX_GROUP = /^[\da-f]{1,4}$/;

const BYTE = /^\d{1,3}$/;

const isByte = (part: string) => BYTE.test(part) && Number(part) <= 255;

// The eight 16-bit groups of an IPv6 address, or null when it is not one.
const ipv6Groups = (address: string): Array<number> | null => {
  // A zone id (`fe80::1%eth0`) names a local interface, not part of the address.
  const halves = (address.split('%')[0] ?? '').toLowerCase().split('::');

  if (halves.length > 2) {
    return null;
  }

  const parts = halves.map((half) => (half ? half.split(':') : []));
  const last = parts.at(-1) ?? [];
  const dotted = last.at(-1)?.includes('.') ? (last.pop() ?? '').split('.') : null;

  // An IPv4 address in the last 32 bits (`::ffff:192.0.2.1`).
  if (dotted) {
    if (dotted.length !== 4 || !dotted.every(isByte)) {
      return null;
    }

    const [a = 0, b = 0, c = 0, d = 0] = dotted.map(Number);

    last.push(((a << 8) | b).toString(16), ((c << 8) | d).toString(16));
  }

  const [head = [], tail = []] = parts;

  if (![...head, ...tail].every((group) => HEX_GROUP.test(group))) {
    return null;
  }

  const missing = 8 - head.length - tail.length;

  if (parts.length === 1 ? missing !== 0 : missing < 1) {
    return null;
  }

  const zeros = Array.from({ length: parts.length === 2 ? missing : 0 }, () => '0');

  return [...head, ...zeros, ...tail].map((group) => Number.parseInt(group, 16));
};

// One subscriber usually holds a whole IPv6 /64 and can pick any address in it, so counting single addresses would
// hand out billions of fresh buckets. IPv4 counts as is; an IPv4-mapped IPv6 address counts as its IPv4 address.
export const rateLimitKey = (address: string) => {
  const groups = address.includes(':') ? ipv6Groups(address) : null;

  if (!groups) {
    return address;
  }

  const [g0, g1, g2, g3, g4, g5, g6 = 0, g7 = 0] = groups;

  if ([g0, g1, g2, g3, g4].every((group) => group === 0) && g5 === 0xff_ff) {
    return [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff].join('.');
  }

  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::/64`;
};

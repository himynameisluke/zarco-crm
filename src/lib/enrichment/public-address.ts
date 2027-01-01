import { BlockList, isIP } from "node:net";

// Which internet addresses the server may connect to when a person typed the
// name. Everything that is not plainly a public host is refused: our own
// network, this machine, cloud metadata, and ranges set aside for other uses.
// From the IANA special-purpose address registries.

const closed = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // this machine
  ["168.63.129.16", 32], // Azure's own services, on a public-looking address
  ["169.254.0.0", 16], // link-local, and cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.31.196.0", 24], // AS112
  ["192.52.193.0", 24], // AMT relays
  ["192.88.99.0", 24], // old 6to4 relays
  ["192.168.0.0", 16], // private
  ["192.175.48.0", 24], // AS112
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and broadcast
] as const) {
  closed.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["2001::", 23], // protocol assignments, Teredo among them
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4, which can carry a private IPv4 address
  ["3fff::", 20], // documentation
] as const) {
  closed.addSubnet(network, prefix, "ipv6");
}

// Public IPv6 is 2000::/3 and nothing else. That leaves out loopback, private
// and link-local addresses, multicast, and IPv4 addresses dressed up as IPv6
// (::ffff:127.0.0.1, 64:ff9b::7f00:1).
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");

/** True for an IP address on the public internet. False for anything else, including text that is not one. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  // A zone ("fe80::1%eth0") only exists on a local network.
  if (version === 0 || address.includes("%")) return false;
  if (version === 4) return !closed.check(address, "ipv4");
  return global6.check(address, "ipv6") && !closed.check(address, "ipv6");
}

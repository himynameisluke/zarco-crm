import { describe, expect, it } from "vitest";

import { canMakeDemo, canManage, grantableRoles, inviteState, roleLabel } from "./team-rules";

describe("roles", () => {
  it("lets owners manage everybody, and admins everybody but owners", () => {
    expect(canManage("owner", "owner")).toBe(true);
    expect(canManage("admin", "admin")).toBe(true);
    expect(canManage("admin", "owner")).toBe(false);
    expect(canManage("member", "member")).toBe(false);
  });

  it("never lets somebody hand out more than they have", () => {
    expect(grantableRoles("admin")).not.toContain("owner");
    expect(grantableRoles("member")).toEqual([]);
  });

  it("shows a role it does not know rather than nothing", () => {
    expect(roleLabel("admin")).toBe("Admin");
    expect(roleLabel("viewer")).toBe("viewer");
  });
});

describe("inviteState", () => {
  const now = new Date("2026-10-25T00:30:00Z");
  const invite = { acceptedAt: null, revokedAt: null, expiresAt: new Date("2026-10-25T00:30:01Z") };

  it("is pending until the moment it runs out", () => {
    expect(inviteState(invite, now)).toBe("pending");
    expect(inviteState({ ...invite, expiresAt: now }, now)).toBe("expired");
  });

  it("stays accepted or revoked after it would have run out", () => {
    const later = new Date("2027-01-01");
    expect(inviteState({ ...invite, acceptedAt: now }, later)).toBe("accepted");
    expect(inviteState({ ...invite, revokedAt: now }, later)).toBe("revoked");
  });
});

describe("canMakeDemo", () => {
  const real = (role: string) => ({ type: "real" as const, role });

  it("is for an owner or admin of a real workspace", () => {
    expect(canMakeDemo([real("owner")])).toBe(true);
    expect(canMakeDemo([real("member"), real("admin")])).toBe(true);
    expect(canMakeDemo([real("member")])).toBe(false);
    expect(canMakeDemo([])).toBe(false);
  });

  it("is once for each person", () => {
    expect(canMakeDemo([real("owner"), { type: "demo", role: "owner" }])).toBe(false);
  });
});

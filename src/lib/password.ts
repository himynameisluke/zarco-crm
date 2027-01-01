import { z } from "zod";

// Length is what makes a password hard to guess. Rules about symbols mostly
// make people write "Password1!". bcrypt, which Supabase uses, reads 72 bytes.
export const PASSWORD_MIN = 10;

export const passwordField = z
  .string({ error: "Choose a password" })
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .refine((v) => new TextEncoder().encode(v).length <= 72, "Use a shorter password: 72 characters at most");

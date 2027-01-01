import { SunMark } from "@/components/brand/sun-mark";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-gradient-to-b from-sky-top via-sky to-sky-soft p-4">
      <div className="flex flex-col items-center gap-2">
        <SunMark size={56} />
        <p className="t-display text-[28px] font-bold tracking-[-0.035em]">Zarco</p>
      </div>
      <div className="w-full max-w-sm rounded-[var(--r-xl)] bg-surface p-6 shadow-pop sm:p-7">
        {children}
      </div>
    </main>
  );
}

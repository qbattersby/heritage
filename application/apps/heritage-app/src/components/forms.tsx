import type { ReactNode } from 'react';
import morning from './tree2d/morning-tree-compact.webp';

export const inputClass =
  'w-full rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-sm text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100 dark:placeholder:text-stone-600';

export const primaryButtonClass =
  'w-full rounded-xl bg-gradient-to-b from-amber-600 to-amber-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:from-amber-500 hover:to-amber-600 disabled:cursor-not-allowed disabled:opacity-40';

export const fieldLabelClass = 'grid gap-1.5 text-sm font-medium text-[var(--ink)]';

export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <main className="heritage-entry">
      <div className="heritage-cover"><img src={morning} alt="" /></div>
      <div className="heritage-form">
        <h1>{title}</h1>
        <p className="entry-intro">{subtitle}</p>
        {children}
      </div>
    </main>
  );
}

export function FormError({ message }: { message: string | null }) {
  return (
    <div role="alert" className="empty:hidden">{message && (
      <p className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 ring-1 ring-red-200 dark:bg-red-950 dark:text-red-300 dark:ring-red-900">
        {message}
      </p>
    )}</div>
  );
}

import Link from 'next/link';
import { Logo } from '@/components/ui';
export default function NotFound() {
  return <main className="min-h-screen grid place-items-center px-4"><div className="text-center"><Logo /><h1 className="text-3xl font-bold mt-6">That page isn’t here</h1><p className="text-muted mt-2">The link may be old, or the show is no longer listed.</p><Link className="link mt-4 inline-block" href="/events">See upcoming shows</Link></div></main>;
}

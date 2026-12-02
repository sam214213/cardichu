'use client';
import { Button } from '@/components/ui/client';
export function PrintButton() { return <Button variant="secondary" onClick={() => window.print()}>Print passes</Button>; }

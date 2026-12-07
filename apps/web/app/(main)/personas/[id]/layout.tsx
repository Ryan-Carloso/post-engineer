import type { ReactNode } from 'react';
import { PersonaKit } from './persona-kit';

export default async function PersonaKitLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PersonaKit personaId={decodeURIComponent(id)}>{children}</PersonaKit>;
}

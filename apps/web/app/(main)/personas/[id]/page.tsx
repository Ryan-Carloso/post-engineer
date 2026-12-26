import { PersonaKit } from './persona-kit';

export default async function PersonaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const { id } = await params;
  const { section } = await searchParams;
  return <PersonaKit personaId={decodeURIComponent(id)} openWhop={section === 'whop'} />;
}

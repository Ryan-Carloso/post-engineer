import { PersonaKit } from './persona-kit';

export default async function PersonaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PersonaKit personaId={decodeURIComponent(id)} />;
}

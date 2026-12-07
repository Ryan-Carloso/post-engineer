import { notFound } from 'next/navigation';
import { isPersonaKitStep } from '@/lib/persona-kit';

export default async function PersonaKitStepPage({ params }: { params: Promise<{ step: string }> }) {
  const { step } = await params;
  if (!isPersonaKitStep(step)) notFound();
  return null;
}

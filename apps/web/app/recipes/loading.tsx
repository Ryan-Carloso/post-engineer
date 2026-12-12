import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { RecipesSkeleton } from './recipes-skeleton';

export default function RecipesLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="recipes" loading fallback={<RecipesSkeleton />} />;
}

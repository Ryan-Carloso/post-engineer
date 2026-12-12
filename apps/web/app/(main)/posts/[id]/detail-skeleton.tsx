export const DetailSkeleton = () => (
  <div className="mx-auto max-w-6xl animate-pulse" data-testid="detail-skeleton">
    <div className="flex items-center gap-3">
      <div className="size-12 rounded-full bg-sunken" />
      <div>
        <div className="h-6 w-48 rounded-lg bg-sunken" />
        <div className="mt-2 h-5 w-24 rounded-full bg-sunken" />
      </div>
    </div>
    <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div>
        <div className="aspect-video w-full rounded-2xl bg-sunken" />
        <div className="mt-6 h-8 w-3/4 rounded bg-sunken" />
        <div className="mt-4 h-4 w-full rounded bg-sunken" />
        <div className="mt-3 h-4 w-1/2 rounded bg-sunken" />
        <div className="mt-6 h-24 w-full rounded-2xl bg-sunken" />
      </div>
      <div className="space-y-4">
        <div className="h-32 rounded-2xl bg-sunken" />
        <div className="h-64 rounded-2xl bg-sunken" />
        <div className="h-40 rounded-2xl bg-sunken" />
      </div>
    </div>
  </div>
);

// Placeholder Home page. The real Home (hero, the two ways to order, how a
// custom order works, featured outfits, footer) is built in step 2.
export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 px-4 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Huza Fashion</h1>
      <p className="text-muted">
        Outfits from the Huza Collection, sewn in your measurements, and custom designs made from your photo.
      </p>
      <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">
        Our new website is on its way.
      </p>
    </main>
  );
}

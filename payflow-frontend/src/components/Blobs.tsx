// Three blurred, slowly drifting colour blobs behind every page.
export default function Blobs() {
  return (
    <div className="pf-blobs" aria-hidden="true">
      <span className="pf-blob pf-blob-1" />
      <span className="pf-blob pf-blob-2" />
      <span className="pf-blob pf-blob-3" />
    </div>
  );
}

import Link from 'next/link';

interface Props {
  page: number;
  pageCount: number;
  url: (page: number) => string;
}

export function Pagination({ page, pageCount, url }: Props) {
  if (pageCount < 2) return null;
  return (
    <nav className="pages" aria-label="Pages">
      {page > 1 && (
        <Link className="btn" href={url(page - 1)}>
          Précédente
        </Link>
      )}
      <span>
        Page {page} sur {pageCount}
      </span>
      {page < pageCount && (
        <Link className="btn" href={url(page + 1)}>
          Suivante
        </Link>
      )}
    </nav>
  );
}

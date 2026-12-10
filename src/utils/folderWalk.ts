// Every page of a listing. Used where a view renders a resource's whole file list (SharePoint, Groups &
// Teams, Entra, Power BI, Azure DB): a single 5,000-row page silently dropped the rest from the list and
// from select-all. Mail / contacts / calendar / archive folder ticks never enumerate: see folderSelection.
export interface WalkPage<T> {
  content: T[];
  totalPages?: number;
}

export async function walkAllPages<T>(
  fetchPage: (page: number, size: number) => Promise<WalkPage<T>>,
  size: number,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const resp = await fetchPage(page, size);
    const content = resp.content || [];
    rows.push(...content);
    if (content.length < size || page >= (resp.totalPages || 1)) return rows;
  }
}

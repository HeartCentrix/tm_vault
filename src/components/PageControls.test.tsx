import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { CallbackStatus, LoadingState, Pagination } from './PageControls';

it('announces loading text without the decorative spinner', () => {
  const html = render(<LoadingState message="Loading files..." />);
  expect(html).toContain('role="status"');
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain('Loading files...');
});

it('replaces pending callback status with an escaped error and return action', () => {
  const props = { title: 'Connecting', accent: 'blue', backLabel: 'Return', onBack: vi.fn() };
  const pending = render(<CallbackStatus {...props} error={null} />);
  expect(pending).toContain('role="status"');
  expect(pending).not.toContain('Return');
  const failed = render(<CallbackStatus {...props} error="<error>" />);
  expect(failed).toContain('role="alert"');
  expect(failed).toContain('&lt;error&gt;');
  expect(failed).toContain('Return');
  expect(failed).not.toContain('spinner');
});

it.each([true, false])('labels pagination and respects both boundaries, compact=%s', compact => {
  const markup = (page: number, totalPages = 2) => render(
    <Pagination compact={compact} label="Results" page={page} totalPages={totalPages} onPageChange={vi.fn()} />
  );
  expect(markup(1)).toMatch(/Previous page"[^>]*disabled/);
  expect(markup(1)).not.toMatch(/Next page"[^>]*disabled/);
  expect(markup(2)).toMatch(/Next page"[^>]*disabled/);
  expect(markup(2)).not.toMatch(/Previous page"[^>]*disabled/);
  expect(markup(1, 0).match(/disabled/g)).toHaveLength(2);
  expect(markup(1, 0)).toContain(compact ? '1 / 1' : 'Page 1 of 1');
});

import { paginationMeta } from './responseHandler.service';

describe('paginationMeta', () => {
  it('uses defaults when the query has no paging params', () => {
    expect(paginationMeta({}, 25)).toEqual({
      count: 25,
      current_page: 1,
      per_page: 10,
      total_pages: 3,
    });
  });

  it('uses the requested page and size', () => {
    expect(paginationMeta({ current_page: '2', per_page: '5' }, 11)).toEqual({
      count: 11,
      current_page: 2,
      per_page: 5,
      total_pages: 3,
    });
  });

  it('falls back to defaults for invalid values', () => {
    expect(paginationMeta({ current_page: '0', per_page: 'x' }, 0)).toMatchObject({
      current_page: 1,
      per_page: 10,
      total_pages: 0,
    });
  });
});

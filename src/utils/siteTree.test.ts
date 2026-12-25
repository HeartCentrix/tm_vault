import { describe, expect, it } from 'vitest';
import { isCovered } from './folderSelection';
import { containerIds, siteTree, type SiteListRow, type SiteNode } from './siteTree';

const HOST = 'contoso.sharepoint.com';
const MAIN = `${HOST}/col/main`;
const main = { id: MAIN, name: 'Team' };
/** A SHAREPOINT_LIST row as the backup stores it. */
const list = (label: string, web: string, name: string, url = ''): SiteListRow => ({
  id: `${web}:${name}`, name, folderPath: `${label}/lists`, createdAt: '2026-12-25T00:00:00Z',
  metadata: { site_id: `${HOST}/col/${web}`, site_label: label, web_url: `https://${HOST}/sites/team${url}/${name}` },
});
const f = (path: string, count = 1) => ({ path, count });
const names = (nodes: SiteNode[]) => nodes.map(n => (n.site ? `[${n.name}]` : n.name));

const lists = [
  list('Finance', 'fin', 'Documents', '/Finance'), // a subsite's row comes first on purpose
  list('Finance/Archive', 'finarc', 'Documents', '/Finance/Archive'),
  list('Projects', 'pro', 'Documents', '/Projects'),
  list('Projects', 'pro', 'Tasks', '/Projects/Lists'),
  list('Projects/Archive', 'proarc', 'Documents', '/Projects/Archive'),
  list('Team', 'main', 'Documents'),
  list('Team', 'main', 'Site Pages'),
];
const folders = [
  f('Finance/lists/Documents', 2), f('Finance/Archive/lists/Documents', 3),
  f('Projects/lists/Documents', 4), f('Projects/lists/Documents/Plans', 5), f('Projects/lists/Tasks', 1),
  f('Projects/Archive/lists/Documents', 6), f('Projects 2/lists/Documents', 100),
  f('Team/lists/Documents', 7), f('Team/lists/Site Pages', 1),
];
/** The stored folders a set of ticks restores (the server: the folder itself and everything below it). */
const taken = (paths: string[], all = folders) => all.map(x => x.path).filter(p => isCovered(p, paths));

describe('siteTree', () => {
  const tree = siteTree(lists, folders.filter(x => !x.path.startsWith('Projects 2')), main);

  it('shows the main site by its id, whatever row comes first, and its subsites beside its lists', () => {
    expect(tree.main).toBe('Team');
    expect(names(tree.nodes(null))).toEqual(['[Finance]', '[Projects]', 'Documents', 'Site Pages']);
  });

  it('opens a subsite at any depth: its own subsites and lists, and the way back', () => {
    expect(names(tree.nodes('Projects'))).toEqual(['[Archive]', 'Documents', 'Tasks']);
    expect(names(tree.nodes('Projects/Archive'))).toEqual(['Documents']);
    expect(tree.trail('Projects/Archive')).toEqual([{ site: 'Projects', name: 'Projects' }, { site: 'Projects/Archive', name: 'Archive' }]);
    expect(tree.trail(null)).toEqual([]);
  });

  it('counts and ticks a subsite with everything below it, and nothing beside it', () => {
    const t = siteTree(lists, folders, main);
    const projects = t.nodes(null).find(n => n.name === 'Projects')!;
    expect(projects.count).toBe(16);
    expect(taken(projects.paths)).toEqual(folders.map(x => x.path).filter(p => p.startsWith('Projects/')));
    expect(t.nodes(null).reduce((n, x) => n + x.count, 0)).toBe(folders.reduce((n, x) => n + x.count, 0));
  });

  it('keeps two subsites called Archive apart', () => {
    expect(tree.nodes('Finance')[0].paths).toEqual(['Finance/Archive']);
    expect(tree.nodes('Projects')[0].paths).toEqual(['Projects/Archive']);
  });

  it('a site without subsites: the lists of its rows, nothing else', () => {
    const t = siteTree([list('Team', 'main', 'Site Pages'), list('Team', 'main', 'Documents')],
      [f('Team/lists/Documents'), f('Team/lists/Without a list row')], main);
    expect(names(t.nodes(null))).toEqual(['Documents', 'Site Pages']);
    expect(t.nodes(null)[0].paths).toEqual(['Team/lists/Documents']);
  });

  it('a renamed site: the id finds it under the old name; content stored under another name stays visible', () => {
    const old = siteTree([list('Old name', 'main', 'Documents')], [f('Old name/lists/Documents')], main);
    expect(names(old.nodes(null))).toEqual(['Documents']);
    const mixed = siteTree([list('Team', 'main', 'Documents'), list('Old name', 'main', 'Tasks')],
      [f('Team/lists/Documents'), f('Old name/lists/Documents', 9), f('Old name/lists/Tasks')], main);
    expect(names(mixed.nodes(null))).toEqual(['[Old name]', 'Documents']);
    expect(names(mixed.nodes('Old name'))).toEqual(['Documents', 'Tasks']);
  });

  it('a "/" or the word "lists" in a title', () => {
    const t = siteTree([list('Team', 'main', 'Documents'), list('R/D', 'rd', 'Documents'), list('lists', 'l', 'Documents'),
      list('lists/lists', 'll', 'Documents')],
    [f('R/D/lists/Documents'), f('lists/lists/Documents', 2), f('lists/lists/lists/Documents', 3)], main);
    expect(names(t.nodes(null))).toEqual(['[lists]', '[R/D]', 'Documents']);
    expect(t.nodes(null)[0].count).toBe(5);
    expect(names(t.nodes('lists'))).toEqual(['[lists]', 'Documents']);
    // The path "lists/lists" is also where the parent keeps its lists: the tick must not take those.
    expect(t.nodes('lists')[0]).toMatchObject({ count: 3, paths: ['lists/lists/lists'] });
  });

  it('a subsite whose name starts the main site\'s title does not take the main site with it', () => {
    const all = [f('HR/lists/Documents'), f('HR/Sub/lists/Documents'), f('HR/Payroll/lists/Documents', 50)];
    const t = siteTree([list('HR/Payroll', 'main', 'Documents'), list('HR', 'hr', 'Documents'), list('HR/Sub', 'sub', 'Documents')],
      all, main);
    const hr = t.nodes(null).find(n => n.site)!;
    expect(hr.count).toBe(2);
    expect(taken(hr.paths, all)).toEqual(['HR/lists/Documents', 'HR/Sub/lists/Documents']);
    expect(names(t.nodes('HR'))).toEqual(['[Sub]', 'Documents']);
  });

  it('a subsite with the title of the main site shares its folders: shown on the main page, never lost', () => {
    const t = siteTree([list('Team', 'sub', 'Documents'), list('Team', 'sub', 'Ideas'), list('Team', 'main', 'Documents')],
      [f('Team/lists/Documents', 2), f('Team/lists/Ideas')], main);
    expect(names(t.nodes(null))).toEqual(['Documents', 'Ideas']);
  });

  it('no list of the main site in the backup: only the subsites, none of them posing as the main site', () => {
    const t = siteTree([list('Projects', 'pro', 'Documents')], [f('Projects/lists/Documents')], main);
    expect(t.main).toBeNull();
    expect(names(t.nodes(null))).toEqual(['[Projects]']);
    // Its files were read although its lists were not: the site's name says whose they are.
    const files = siteTree([list('Projects', 'pro', 'Documents')], [f('Team/lists/Documents'), f('Projects/lists/Documents')], main);
    expect(names(files.nodes(null))).toEqual(['[Projects]', 'Documents']);
  });

  it('a subsite whose lists were not read is found by its files; its parent may be missing', () => {
    const t = siteTree([list('Team', 'main', 'Documents')], [f('Projects/Archive/lists/Documents/Old')], main);
    expect(names(t.nodes(null))).toEqual(['[Projects/Archive]', 'Documents']);
    expect(names(t.nodes('Projects/Archive'))).toEqual(['Documents']);
  });

  it('a list with "/" in its name is one list', () => {
    const t = siteTree([list('Team', 'main', 'Documents'), list('Projects', 'pro', 'In/Out')], [f('Projects/lists/In/Out/2026')], main);
    expect(names(t.nodes('Projects'))).toEqual(['In/Out']);
  });

  it('a group knows no site id: the main site is the one whose lists sit highest', () => {
    const t = siteTree(lists, folders, { id: 'group-id', name: 'Whatever' });
    expect(t.main).toBe('Team');
  });

  it('rows without site id and address (first releases): the first name found, as before', () => {
    const bare = (label: string, name: string): SiteListRow => ({ id: name, name, folderPath: `${label}/lists`, metadata: {} });
    const t = siteTree([bare('Team', 'Documents'), bare('Projects', 'Documents')], [], main);
    expect(names(t.nodes(null))).toEqual(['[Projects]', 'Documents']);
  });

  it('raw Microsoft paths of old backups are no sites', () => {
    const t = siteTree([list('Team', 'main', 'Documents')], [f('/drives/b!x/root:/lists/a'), f('')], main);
    expect(names(t.nodes(null))).toEqual(['Documents']);
  });

  it('600 subsites and 100,000 folders: quick', () => {
    const L = [list('Team', 'main', 'Documents')];
    const F = [f('Team/lists/Documents')];
    for (let s = 0; s < 600; s++) {
      const label = s % 3 ? `Dept ${s - (s % 3)}/Sub ${s}` : `Dept ${s}`;
      L.push(list(label, `w${s}`, 'Documents', `/${label}`));
      for (let d = 0; d < 167; d++) F.push(f(`${label}/lists/Documents/Year/Folder ${d}`));
    }
    const t0 = performance.now();
    const t = siteTree(L, F, main);
    const root = t.nodes(null);
    const ms = performance.now() - t0;
    expect(root).toHaveLength(201);
    expect(root.reduce((n, x) => n + x.count, 0)).toBe(F.length);
    expect(ms).toBeLessThan(1500);
  });
});

describe('containerIds', () => {
  it('names the list rows a subsite tick would hand to the restore as items', () => {
    expect(containerIds(lists, ['Projects'])).toEqual(['pro:Documents', 'pro:Tasks', 'proarc:Documents']);
    expect(containerIds(lists, ['Team/lists/Documents'])).toEqual([]);
  });
});

import { expect, it } from 'vitest';
import { groupVmItems } from './vmItems';

it('retains first configuration, identity and source order across mixed VM rows', () => {
  const input = ['config', 'DISK', 'volume', 'CONFIG', 'disk', 'nic', 'PUBLIC_IP', 'OTHER']
    .map((type, id) => ({ itemType: `AZURE_VM_${type}`, id }));
  const result = groupVmItems(input);
  expect(result.configItem).toBe(input[0]);
  expect(result.disks).toEqual([input[1], input[4]]);
  expect(result.volumes).toEqual([input[2]]);
  expect(result.nics).toEqual([input[5]]);
  expect(result.pips).toEqual([input[6]]);
  expect(groupVmItems([])).toEqual({ configItem: null, disks: [], volumes: [], nics: [], pips: [] });
});

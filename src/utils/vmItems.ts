/** Preserve backend order. The first configuration and first selected detail
 * are also used as the default targets for audited downloads. */
export function groupVmItems<T extends { itemType: string }>(items: readonly T[]) {
  let configItem: T | null = null;
  const disks: T[] = [], volumes: T[] = [], nics: T[] = [], pips: T[] = [];
  for (const item of items) {
    switch (item.itemType?.toUpperCase()) {
      case 'AZURE_VM_CONFIG': configItem ??= item; break;
      case 'AZURE_VM_DISK': disks.push(item); break;
      case 'AZURE_VM_VOLUME': volumes.push(item); break;
      case 'AZURE_VM_NIC': nics.push(item); break;
      case 'AZURE_VM_PUBLIC_IP': pips.push(item); break;
    }
  }
  return { configItem, disks, volumes, nics, pips };
}

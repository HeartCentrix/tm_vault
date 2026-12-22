/** Fields used from the ARM VM, disk, NIC and public IP detail responses. */
export interface VolumeFile { name: string; isDirectory: boolean }
export interface NicRef { id?: string }
export interface Extension { name?: string }
export interface IpConfiguration {
  properties?: {
    primary?: boolean;
    privateIPAddress?: string;
    privateIPAllocationMethod?: string;
    subnet?: NicRef;
    publicIPAddress?: NicRef & { properties?: { publicIPAllocationMethod?: string } };
  };
}

export interface VmConfig {
  id?: string;
  name?: string;
  location?: string;
  subscription_id?: string;
  resource_group?: string;
  sku?: { name?: string; tier?: string };
  type?: string;
  tags?: Record<string, string>;
  zones?: string[];
  properties?: {
    storageProfile?: {
      diskControllerType?: string;
      osDisk?: { name?: string; osType?: string };
      imageReference?: { offer?: string; publisher?: string; sku?: string };
      dataDisks?: unknown[];
    };
    hardwareProfile?: { vmSize?: string };
    osProfile?: { computerName?: string };
    networkProfile?: { networkInterfaces?: NicRef[] };
    securityProfile?: {
      uefiSettings?: { secureBootEnabled?: boolean; vTpmEnabled?: boolean };
      encryptionAtHost?: boolean;
      securityType?: string;
    };
    additionalCapabilities?: { hibernationEnabled?: boolean };
    applicationProfile?: { galleryApplications?: { packageReferenceId?: string }[] };
    availabilitySet?: NicRef;
    capacityReservation?: { capacityReservationGroup?: NicRef };
    proximityPlacementGroup?: NicRef;
    virtualMachineScaleSet?: NicRef;
    resources?: Extension[];
    creationData?: { createOption?: string };
    supportedCapabilities?: { acceleratedNetwork?: boolean; architecture?: string; supportedHibernation?: boolean };
    encryption?: { type?: string };
    diskIOPSReadWrite?: number;
    diskMBpsReadWrite?: number;
    diskSizeGB?: number;
    hyperVGeneration?: string;
    lastOwnershipUpdateTime?: string;
    networkAccessPolicy?: string;
    osType?: string;
    tier?: string;
    timeCreated?: string;
    ddosSettings?: { ddosProtectionPlan?: NicRef; protectionMode?: string };
    dnsSettings?: { domainNameLabelScope?: string; fqdn?: string };
    enableAcceleratedNetworking?: boolean;
    enableIPForwarding?: boolean;
    idleTimeoutInMinutes?: number;
    ipAddress?: string;
    ipConfiguration?: NicRef;
    ipConfigurations?: IpConfiguration[];
    macAddress?: string;
    networkSecurityGroup?: NicRef;
    publicIPAddressVersion?: string;
    publicIPAllocationMethod?: string;
    resourceGuid?: string;
  };
}

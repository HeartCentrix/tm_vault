export interface Identity { id?: string; displayName?: string; email?: string; userPrincipalName?: string; mail?: string }
export interface Sender { user?: Identity; application?: Identity }
export interface MessageReference { messageId?: string; messagePreview?: string; messageSender?: Sender }
export interface GraphAttachment {
  id?: string; name?: string; contentType?: string | null; content?: string | MessageReference; contentUrl?: string;
}
export interface Recipient { emailAddress?: { address?: string; name?: string } }
export interface Attendee extends Recipient { type?: string; status?: { response?: string } }
export interface Mention { id?: number; mentionText?: string; mentioned?: Sender }
export interface Recurrence { pattern?: { type?: string } }
export interface SystemEvent {
  '@odata.type'?: string;
  initiator?: Sender & Identity;
  members?: (Identity & Sender)[];
  callDuration?: string;
  chatDisplayName?: string;
}

interface ChecklistItem { displayName?: string; title?: string; isChecked?: boolean }
interface LinkedResource { applicationName?: string; displayName?: string; webUrl?: string }
interface GraphTime { date?: string; dateTime?: string }
interface PowerProperties {
  displayName?: string;
  createdBy?: Identity & Sender;
  environment?: { name?: string };
  owner?: Identity;
  appType?: string;
  createdTime?: string;
  lastModifiedTime?: string;
  state?: string;
  definitionSummary?: { triggers?: object; actions?: object };
  trigger?: { type?: string };
  connectorGroups?: { classification?: string; connectors?: unknown[] }[];
  environmentType?: string;
  policyType?: string;
}

/** Optional fields reflect the workload and the capture generation. */

export interface GraphRecord extends PowerProperties, Record<string, unknown> {
  id?: string;
  name?: string;
  subject?: string;
  bodyPreview?: string;
  createdDateTime?: string;
  sentDateTime?: string;
  receivedDateTime?: string;
  deletedDateTime?: string;
  parentMessageId?: string;
  replyToId?: string;
  topic?: string;
  showAs?: string;
  importance?: string;

  from?: Sender & Recipient;
  eventDetail?: SystemEvent;
  reactions?: { reactionType?: string; displayName?: string; user?: Sender }[];
  start?: GraphTime;
  end?: GraphTime;
  location?: string | { displayName?: string };
  organizer?: Recipient;
  hasAttachments?: boolean;
  isAllDay?: boolean;
  isOnlineMeeting?: boolean;
  categories?: string[];

  // Files, Planner, To Do and Power Platform
  file?: { hashes?: { quickXorHash?: string }; mimeType?: string };
  parentReference?: { path?: string };
  size?: number;
  lastModifiedBy?: Sender;
  lastModifiedDateTime?: string;
  webUrl?: string;
  mimeType?: string;
  title?: string;
  dueDateTime?: string | GraphTime;
  percentComplete?: number;
  priority?: number;
  assignments?: object;
  planId?: string;
  details?: { description?: string; checklist?: Record<string, ChecklistItem> };
  checklistItems?: ChecklistItem[];
  linkedResources?: LinkedResource[];
  properties?: PowerProperties;
  value?: unknown[];
  server_type?: string;

  // Entra directory, devices and audit events
  department?: string;
  description?: string;
  jobTitle?: string;
  mail?: string;
  mailNickname?: string;
  userPrincipalName?: string;
  userType?: string;
  officeLocation?: string;
  mobilePhone?: string;
  classification?: string;
  visibility?: string;
  _app_bucket?: string;
  _audit_bucket?: string;
  _intune_bucket?: string;
  _owner_display?: string;
  _sec_bucket?: string;
  activityDateTime?: string;
  activityDisplayName?: string;
  appId?: string;
  category?: string;
  createdByAppId?: string;
  loggedByService?: string;
  operatingSystem?: string;
  operatingSystemVersion?: string;
  operationName?: string;
  operationType?: string;
  registrationDateTime?: string;
  result?: string;
  trustType?: string;
  userDisplayName?: string;
  accountEnabled?: boolean;
  mailEnabled?: boolean;
  securityEnabled?: boolean;
  isBuiltIn?: boolean;
  isCompliant?: boolean;
  isManaged?: boolean;
  groupTypes?: string[];
  businessPhones?: string[];
  otherMails?: string[];
  proxyAddresses?: string[];
  _memberCount?: number;
  _members?: (Identity & Sender)[];
  _owners?: Identity[];
  rolePermissions?: { allowedResourceActions?: string[] }[];
  appRoles?: { displayName?: string; value?: string }[];
  requiredResourceAccess?: { resourceAppId?: string; resourceAccess?: { id?: string; type?: string }[] }[];
  initiatedBy?: Sender & { app?: Identity };
  status?: string | { errorCode?: number; failureReason?: string };
  targetResources?: { type?: string; displayName?: string }[];
  additionalDetails?: { key?: string; value?: unknown }[];
  body?: { content?: string; contentType?: string };
  toRecipients?: Recipient[];
  ccRecipients?: Recipient[];
  attachments?: GraphAttachment[];
  mentions?: Mention[];
  attendees?: Attendee[];
  recurrence?: Recurrence;
}
export interface SnapshotMetadata extends Record<string, unknown> {
  channelName?: string;
  chatTopic?: string;
  threadId?: string;
  senderEmail?: string;
  environmentId?: string;
  kind?: string;
  notebookId?: string;
  planId?: string;
  sectionId?: string;
  enrich_status?: string;
  created?: string;
  created_by?: string;
  last_modified?: string;
  modified?: string;
  modified_by?: string;
  server_relative_url?: string;
  title?: string;
  web_url?: string;
  database_name?: string;
  schema?: string;
  server_type?: string;
  file_system?: string;
  mount_point?: string;
  os_type?: string;
  volume_kind?: string;
  ip_address?: string;
  subscription_id?: string;
  resource_group?: string;
  location?: string;
  count?: number;
  size_bytes?: number;
  size_gb?: number;
  file?: { Length?: number };
  checklist?: ChecklistItem[];
  linked?: LinkedResource[];
  // Earlier message captures stored the Graph body directly on metadata.
  body?: GraphRecord['body'];
  raw?: GraphRecord;
  columns?: Record<string, unknown>;
}
export interface ResourceData extends Record<string, unknown> {
  azure_region?: string;
  location?: string;
  subscription_id?: string;
  azure_subscription_id?: string;
  resource_group?: string;
  azure_resource_group?: string;
  server_name?: string;
}
export interface Subsite { lastModifiedDateTime?: string; id: string; name?: string; webUrl?: string; displayName?: string }
export interface DatabaseConfig {
  admin_login?: string;
  administratorLogin?: string;
  administrator_login?: string;
  availabilityZone?: string;
  availability_zone?: string;
  backup_storage_redundancy?: string;
  compute_size?: string;
  connectivity_method?: string;
  createdAt?: string;
  endpoint?: string;
  engine?: string;
  fullyQualifiedDomainName?: string;
  fully_qualified_domain_name?: string;
  location?: string;
  name?: string;
  pricing_tier?: string;
  replicationRole?: string;
  replication_role?: string;
  resourceGroup?: string;
  resource_group?: string;
  serverName?: string;
  server_name?: string;
  server_type?: string;
  subscriptionId?: string;
  subscription_id?: string;
  tier?: string;
  timeCreated?: string;
  time_created?: string;
  version?: string;
  sku?: string | { name?: string; tier?: string; capacity?: number };
  backup?: { backupRetentionDays?: number };
  backup_retention_days?: number;
  firewallRuleCount?: number;
  firewall_rule_count?: number;
  firewallRules?: unknown[];
  firewall_rules?: unknown[];
  ha_enabled?: boolean;
  highAvailability?: { mode?: string };
  maintenance?: { configurationName?: string; customWindow?: string };
  network?: { privateEndpointCount?: number; publicNetworkAccess?: string };
  storage?: { autoGrow?: string; storageSizeGB?: number };
  storage_autogrow?: string;
  storage_gb?: number;
  auto_pause_delay?: number;
  authentication?: { method?: string; sql_admin?: string; entra_admin?: string };
  identity?: { user_assigned_count?: number; primary_user_assigned?: string; system_assigned?: string };
  replication?: { replica_count?: number };
  ledger?: { enabled?: boolean; digest_storage?: string };
  secure_enclaves?: string;
  configuration?: string;
}
export type TableRow = unknown[] | Record<string, unknown>;

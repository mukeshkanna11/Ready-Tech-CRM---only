import { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Button, Card, Field, LookupPicker, Page, PageHeader, usePalette } from '@/components/ui';

export type DailyModule = 'leads' | 'contacts' | 'companies' | 'activities' | 'tasks';
export type Choice = { label: string; value: string };
type Lookups = { companies?: any[]; users?: any[]; leads?: any[]; contacts?: any[]; opportunities?: any[]; sources?: any[] };
type Definition = { key: string; label: string; type?: 'number' | 'date' | 'datetime' | 'multiline' | 'choice'; options?: string[]; lookup?: keyof Lookups; required?: boolean };

const definitions: Record<DailyModule, Definition[]> = {
  leads: [
    { key: 'name', label: 'Lead name', required: true }, { key: 'designation', label: 'Designation' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'alternatePhone', label: 'Alternate phone' }, { key: 'companyName', label: 'Company name' }, { key: 'gstin', label: 'GSTIN' }, { key: 'panNumber', label: 'PAN number' },
    { key: 'source', label: 'Source', type: 'choice' }, { key: 'status', label: 'Status', type: 'choice', options: ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'] }, { key: 'assignedTo', label: 'Owner', lookup: 'users' }, { key: 'company', label: 'Related company', lookup: 'companies' }, { key: 'contact', label: 'Related contact', lookup: 'contacts' },
    { key: 'value', label: 'Potential value', type: 'number' }, { key: 'currency', label: 'Currency' }, { key: 'expectedCloseDate', label: 'Expected close date', type: 'date' }, { key: 'nextFollowUpAt', label: 'Next follow-up (date/time)', type: 'datetime' }, { key: 'lostReason', label: 'Lost reason' }, { key: 'tags', label: 'Tags (comma separated)' }, { key: 'address', label: 'Address', type: 'multiline' }, { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'country', label: 'Country' }, { key: 'postalCode', label: 'Postal code' },
  ],
  contacts: [
    { key: 'firstName', label: 'First name', required: true }, { key: 'lastName', label: 'Last name' }, { key: 'designation', label: 'Designation' }, { key: 'department', label: 'Department' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'alternatePhone', label: 'Alternate phone' }, { key: 'website', label: 'Website' }, { key: 'company', label: 'Company', lookup: 'companies' }, { key: 'owner', label: 'Owner', lookup: 'users' }, { key: 'source', label: 'Source' }, { key: 'status', label: 'Status', type: 'choice', options: ['ACTIVE', 'INACTIVE'] }, { key: 'lastContactAt', label: 'Last contact (date/time)', type: 'datetime' }, { key: 'nextFollowUpAt', label: 'Next follow-up (date/time)', type: 'datetime' }, { key: 'tags', label: 'Tags (comma separated)' }, { key: 'notes', label: 'Notes', type: 'multiline' }, { key: 'address', label: 'Address', type: 'multiline' }, { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'country', label: 'Country' }, { key: 'postalCode', label: 'Postal code' },
  ],
  companies: [
    { key: 'name', label: 'Company name', required: true }, { key: 'legalName', label: 'Legal name' }, { key: 'companyCode', label: 'Company code' }, { key: 'description', label: 'Description', type: 'multiline' }, { key: 'industry', label: 'Industry' }, { key: 'companyType', label: 'Company type', type: 'choice', options: ['PROSPECT', 'CUSTOMER', 'PARTNER', 'VENDOR', 'COMPETITOR', 'OTHER'] }, { key: 'ownership', label: 'Ownership', type: 'choice', options: ['PRIVATE', 'PUBLIC', 'GOVERNMENT', 'PARTNERSHIP', 'SOLE_PROPRIETORSHIP', 'OTHER'] }, { key: 'employeeCount', label: 'Employee count', type: 'number' }, { key: 'annualRevenue', label: 'Annual revenue', type: 'number' }, { key: 'website', label: 'Website' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'alternatePhone', label: 'Alternate phone' }, { key: 'fax', label: 'Fax' }, { key: 'owner', label: 'Owner', lookup: 'users' },
    { key: 'billingAddressLine1', label: 'Billing address' }, { key: 'billingAddressLine2', label: 'Billing address line 2' }, { key: 'billingCity', label: 'Billing city' }, { key: 'billingState', label: 'Billing state' }, { key: 'billingCountry', label: 'Billing country' }, { key: 'billingPostalCode', label: 'Billing postal code' }, { key: 'shippingAddressLine1', label: 'Shipping address' }, { key: 'shippingAddressLine2', label: 'Shipping address line 2' }, { key: 'shippingCity', label: 'Shipping city' }, { key: 'shippingState', label: 'Shipping state' }, { key: 'shippingCountry', label: 'Shipping country' }, { key: 'shippingPostalCode', label: 'Shipping postal code' },
    { key: 'gstin', label: 'GSTIN' }, { key: 'pan', label: 'PAN' }, { key: 'taxId', label: 'Tax ID' }, { key: 'registrationNumber', label: 'Registration number' }, { key: 'source', label: 'Source', type: 'choice', options: ['WEBSITE', 'REFERRAL', 'SOCIAL_MEDIA', 'ADVERTISEMENT', 'EMAIL', 'PHONE', 'WALK_IN', 'IMPORT', 'OTHER'] }, { key: 'status', label: 'Status', type: 'choice', options: ['PROSPECT', 'CUSTOMER', 'ACTIVE', 'INACTIVE', 'LEAD', 'CHURNED'] }, { key: 'rating', label: 'Rating', type: 'choice', options: ['HOT', 'WARM', 'COLD'] }, { key: 'tags', label: 'Tags (comma separated)' },
  ],
  activities: [
    { key: 'type', label: 'Activity type', type: 'choice', options: ['CALL', 'EMAIL', 'MEETING', 'DEMO', 'FOLLOW_UP', 'WHATSAPP', 'SMS', 'TASK', 'NOTE', 'OTHER'] }, { key: 'subject', label: 'Subject', required: true }, { key: 'description', label: 'Description', type: 'multiline' }, { key: 'status', label: 'Status', type: 'choice', options: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] }, { key: 'priority', label: 'Priority', type: 'choice', options: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] }, { key: 'outcome', label: 'Outcome', type: 'choice', options: ['', 'NO_RESPONSE', 'CONNECTED', 'INTERESTED', 'NOT_INTERESTED', 'FOLLOW_UP_REQUIRED', 'MEETING_SCHEDULED', 'DEMO_SCHEDULED', 'PROPOSAL_REQUESTED', 'CONVERTED', 'LOST', 'OTHER'] }, { key: 'assignedTo', label: 'Assigned to', lookup: 'users' }, { key: 'lead', label: 'Lead', lookup: 'leads' }, { key: 'company', label: 'Company', lookup: 'companies' }, { key: 'contact', label: 'Contact', lookup: 'contacts' }, { key: 'opportunity', label: 'Opportunity', lookup: 'opportunities' }, { key: 'scheduledAt', label: 'Scheduled date/time', type: 'datetime' }, { key: 'dueAt', label: 'Due date/time', type: 'datetime' }, { key: 'durationMinutes', label: 'Duration (minutes)', type: 'number' }, { key: 'reminderEnabled', label: 'Reminder', type: 'choice', options: ['false', 'true'] }, { key: 'reminderAt', label: 'Reminder date/time', type: 'datetime' }, { key: 'location', label: 'Location' }, { key: 'meetingLink', label: 'Meeting link' }, { key: 'phoneNumber', label: 'Phone number' }, { key: 'emailAddress', label: 'Email address' }, { key: 'tags', label: 'Tags (comma separated)' }, { key: 'internalNotes', label: 'Internal notes', type: 'multiline' },
  ],
  tasks: [
    { key: 'title', label: 'Task title', required: true }, { key: 'description', label: 'Description', type: 'multiline' }, { key: 'status', label: 'Status', type: 'choice', options: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] }, { key: 'priority', label: 'Priority', type: 'choice', options: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] }, { key: 'startAt', label: 'Start date/time', type: 'datetime' }, { key: 'dueAt', label: 'Due date/time', type: 'datetime' }, { key: 'reminderEnabled', label: 'Reminder', type: 'choice', options: ['false', 'true'] }, { key: 'reminderAt', label: 'Reminder date/time', type: 'datetime' }, { key: 'assignedTo', label: 'Assigned to', lookup: 'users' }, { key: 'lead', label: 'Lead', lookup: 'leads' }, { key: 'company', label: 'Company', lookup: 'companies' }, { key: 'contact', label: 'Contact', lookup: 'contacts' }, { key: 'opportunity', label: 'Opportunity', lookup: 'opportunities' },
  ],
};

const singular: Record<DailyModule, string> = { leads: 'Lead', contacts: 'Contact', companies: 'Company', activities: 'Activity', tasks: 'Task' };
const idOf = (value: any) => typeof value === 'object' && value ? String(value._id || value.id || '') : String(value || '');
const localDateTime = (value: unknown) => { if (!value) return ''; const date = new Date(String(value)); if (Number.isNaN(date.getTime())) return ''; const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return shifted.toISOString().slice(0, 16); };

export function seedRecord(module: DailyModule, record?: any): Record<string, string> {
  const source = record || {};
  const fields = Object.fromEntries(definitions[module].map(({ key }) => [key, ''])) as Record<string, string>;
  Object.keys(fields).forEach((key) => {
    let value = source[key];
    if (module === 'companies' && key.startsWith('billing')) value = source.billingAddress?.[key.replace('billing', '').replace(/^./, (c: string) => c.toLowerCase())];
    if (module === 'companies' && key.startsWith('shipping')) value = source.shippingAddress?.[key.replace('shipping', '').replace(/^./, (c: string) => c.toLowerCase())];
    if (key === 'reminderEnabled') value = source.reminderEnabled ? 'true' : 'false';
    if (['assignedTo', 'owner', 'company', 'contact', 'lead', 'opportunity'].includes(key)) value = idOf(value);
    if (key === 'tags' && Array.isArray(value)) value = value.join(', ');
    if (['scheduledAt', 'dueAt', 'startAt', 'reminderAt', 'lastContactAt', 'nextFollowUpAt'].includes(key)) value = localDateTime(value);
    fields[key] = value === null || value === undefined ? (key === 'reminderEnabled' ? 'false' : '') : String(value);
  });
  if (!record) {
    if (module === 'leads') Object.assign(fields, { source: 'WEBSITE', status: 'NEW', currency: 'INR', country: 'India' });
    if (module === 'contacts') fields.status = 'ACTIVE';
    if (module === 'companies') Object.assign(fields, { companyType: 'PROSPECT', ownership: 'PRIVATE', billingCountry: 'India', shippingCountry: 'India', source: 'WEBSITE', status: 'PROSPECT', rating: 'WARM' });
    if (module === 'activities') Object.assign(fields, { type: 'CALL', status: 'PENDING', priority: 'MEDIUM' });
    if (module === 'tasks') Object.assign(fields, { status: 'PENDING', priority: 'MEDIUM' });
  }
  return fields;
}

export function serializeRecord(module: DailyModule, values: Record<string, string>): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...values };
  definitions[module].forEach(({ key, type }) => {
    if (type === 'number') payload[key] = values[key] === '' ? 0 : Number(values[key]);
    if (type === 'date' || type === 'datetime') payload[key] = values[key] ? new Date(values[key]).toISOString() : null;
  });
  if (module === 'leads') {
    payload.tags = values.tags.split(',').map((tag) => tag.trim().toUpperCase()).filter(Boolean);
    payload.value = Number(values.value || 0); payload.currency = (values.currency || 'INR').toUpperCase();
    if (!values.assignedTo) delete payload.assignedTo;
    if (!values.company) delete payload.company;
    if (!values.contact) delete payload.contact;
  }
  if (module === 'contacts') {
    payload.tags = values.tags.split(',').map((tag) => tag.trim().toUpperCase()).filter(Boolean);
    payload.company = values.company || null; payload.owner = values.owner || null;
  }
  if (module === 'companies') {
    payload.employeeCount = Number(values.employeeCount || 0); payload.annualRevenue = Number(values.annualRevenue || 0);
    payload.billingAddress = { addressLine1: values.billingAddressLine1 || '', addressLine2: values.billingAddressLine2 || '', city: values.billingCity || '', state: values.billingState || '', country: values.billingCountry || '', postalCode: values.billingPostalCode || '' };
    payload.shippingAddress = { addressLine1: values.shippingAddressLine1 || '', addressLine2: values.shippingAddressLine2 || '', city: values.shippingCity || '', state: values.shippingState || '', country: values.shippingCountry || '', postalCode: values.shippingPostalCode || '' };
    payload.tags = values.tags.split(',').map((tag) => tag.trim()).filter(Boolean); payload.owner = values.owner || undefined;
    [...Object.keys(values).filter((key) => key.startsWith('billing')), ...Object.keys(values).filter((key) => key.startsWith('shipping'))].forEach((key) => delete payload[key]);
  }
  if (module === 'activities') {
    payload.reminderEnabled = values.reminderEnabled === 'true'; payload.durationMinutes = values.durationMinutes ? Number(values.durationMinutes) : undefined;
    payload.tags = values.tags.split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean);
    ['assignedTo', 'lead', 'company', 'contact', 'opportunity'].forEach((key) => { if (!values[key]) delete payload[key]; });
    if (!payload.reminderEnabled) payload.reminderAt = null;
  }
  if (module === 'tasks') {
    payload.reminderEnabled = values.reminderEnabled === 'true';
    ['assignedTo', 'lead', 'company', 'contact', 'opportunity'].forEach((key) => { if (!values[key]) delete payload[key]; });
    if (!payload.reminderEnabled) payload.reminderAt = null;
  }
  return payload;
}

export function RecordEditor({ module, record, lookups, initialValues, onCancel, onSave }: { module: DailyModule; record?: any; lookups: Lookups; initialValues?: Record<string, string>; onCancel: () => void; onSave: (payload: Record<string, unknown>) => Promise<void> }) {
  const c = usePalette(); const [values, setValues] = useState(() => ({ ...seedRecord(module, record), ...initialValues })); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const fields = useMemo(() => definitions[module], [module]);
  const choices = (field: Definition): Choice[] => {
    if (field.lookup) {
      const list = lookups[field.lookup] || [];
      const labelOf = (item: any) => item.name || [item.firstName, item.lastName].filter(Boolean).join(' ') || item.email || item.title || item.subject || 'Record';
      return [{ label: 'None', value: '' }, ...list.map((item) => ({ label: labelOf(item), value: String(item._id) }))];
    }
    if (field.key === 'source' && module === 'leads') {
      return [{ label: 'Website', value: 'WEBSITE' }, { label: 'Referral', value: 'REFERRAL' }, { label: 'Social media', value: 'SOCIAL_MEDIA' }, { label: 'Advertisement', value: 'ADVERTISEMENT' }, { label: 'Email', value: 'EMAIL' }, { label: 'Phone', value: 'PHONE' }, { label: 'Walk in', value: 'WALK_IN' }, { label: 'Import', value: 'IMPORT' }, { label: 'Other', value: 'OTHER' }, ...(lookups.sources || []).map((item) => ({ label: item.name, value: item.key }))];
    }
    return (field.options || []).map((value) => ({ label: value ? value.replaceAll('_', ' ') : 'None', value }));
  };
  const update = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const save = async () => {
    const required = fields.find((field) => field.required && !values[field.key]?.trim());
    if (required) { setError(`${required.label} is required.`); return; }
    if (values.email && !/^\S+@\S+\.\S+$/.test(values.email)) { setError('Enter a valid email address.'); return; }
    for (const field of fields.filter((item) => item.type === 'date' || item.type === 'datetime')) {
      if (values[field.key] && Number.isNaN(new Date(values[field.key]).getTime())) { setError(`${field.label} is not a valid date.`); return; }
    }
    setSaving(true); setError('');
    try { await onSave(serializeRecord(module, values)); } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save this record.'); } finally { setSaving(false); }
  };
  return <Page><PageHeader title={`${record ? 'Edit' : 'New'} ${singular[module]}`} subtitle="Complete the fields used by your CRM workflow." onBack={onCancel} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14, paddingBottom: 26 }}>
      {error ? <Card><Text accessibilityLiveRegion="polite" style={{ color: c.red }}>{error}</Text></Card> : null}
      {fields.map((field) => <View key={field.key}>
        {field.type === 'choice' || field.lookup || (field.key === 'source' && module === 'leads') ? <LookupPicker label={field.label} value={values[field.key]} options={choices(field)} onChange={(value) => update(field.key, value)} /> : <Field label={field.label} value={values[field.key] || ''} onChangeText={(value) => update(field.key, value)} keyboardType={field.type === 'number' ? 'decimal-pad' : 'default'} multiline={field.type === 'multiline'} placeholder={field.type === 'date' ? 'YYYY-MM-DD' : field.type === 'datetime' ? 'YYYY-MM-DDTHH:mm' : undefined} />}
      </View>)}
      <View style={{ flexDirection: 'row', gap: 10 }}><View style={{ flex: 1 }}><Button title={saving ? 'Saving…' : 'Save'} disabled={saving} onPress={() => void save()} /></View><View style={{ flex: 1 }}><Button title="Cancel" secondary onPress={onCancel} /></View></View>
    </ScrollView>
  </Page>;
}

export const dailyModuleTitle = (module: DailyModule) => singular[module];

/**
 * AI agent API calls. Every helper returns the agent view for one requirement:
 * { stage, testMode, readsWith, readsWithLabel, run, quotes, waitingCount, tripDetails, pending, log, reminder }
 */
import { api } from '../../services/api';

const base = (ref) => `/agent/requirements/${encodeURIComponent(ref)}`;

export const agentService = {
  async get(ref) {
    const { data } = await api.get(base(ref));
    return data.data.agent;
  },

  /** Let the agent pick transporters and send the enquiry (requirement at the Enquiry step). */
  async start(ref) {
    const { data } = await api.post(`${base(ref)}/start`);
    return data.data.agent;
  },

  /** Quotations step: active transporters with WhatsApp who were not sent the enquiry yet. */
  async otherTransporters(ref) {
    const { data } = await api.get(`${base(ref)}/other-transporters`);
    return data.data.transporters;
  },

  /** Quotations step: send the same WhatsApp enquiry to more transporters. Returns { added, message }. */
  async invite(ref, transporterIds) {
    const { data } = await api.post(`${base(ref)}/invite`, { transporterIds });
    return { ...data.data, message: data.message };
  },

  /** Remind everybody who hasn't replied yet. */
  async remind(ref) {
    const { data } = await api.post(`${base(ref)}/remind`);
    return data.data.agent;
  },

  /** Delivery step: upload a POD photo or PDF; the AI agent checks it in the background. */
  async uploadDocument(ref, file) {
    const { data } = await api.post(`${base(ref)}/documents`, file, {
      headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name) },
      transformRequest: [(body) => body], // send the file as it is, not as JSON
      timeout: 120000, // big files on slow links
    });
    return data.data.agent;
  },

  /** Test mode only: the booked transporter "sends" this file on WhatsApp. */
  async simulateWhatsAppDocument(ref, file, caption = '') {
    const { data } = await api.post(`${base(ref)}/documents/simulate-whatsapp`, file, {
      headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name), 'X-Caption': encodeURIComponent(caption) },
      transformRequest: [(body) => body],
      timeout: 120000,
    });
    return data.data.agent;
  },

  /** Payment step: transporter details (from Transporters), verified POD, settlement and any saved approval. */
  async getFinalApproval(ref) {
    const { data } = await api.get(`${base(ref)}/final-approval`);
    return data.data.finalApproval;
  },

  async giveFinalApproval(ref, note) {
    const { data } = await api.post(`${base(ref)}/final-approval`, { note });
    return data.data.finalApproval;
  },

  /** The uploaded file, as a blob URL for the preview (the API needs the login token, so no plain <img src>). */
  async documentUrl(ref, documentId) {
    const { data } = await api.get(`${base(ref)}/documents/${documentId}/file`, { responseType: 'blob' });
    return URL.createObjectURL(data);
  },

  async recheckDocument(ref, documentId) {
    const { data } = await api.post(`${base(ref)}/documents/${documentId}/recheck`);
    return data.data.agent;
  },

  /** The admin's own check: status 'verified' or 'rejected' (a note is required when rejecting). */
  async reviewDocument(ref, documentId, status, note) {
    const { data } = await api.post(`${base(ref)}/documents/${documentId}/review`, { status, note });
    return data.data.agent;
  },

  /** Transporter check: every quoting transporter cross-checked against their own past trips. */
  async vetting(ref) {
    const { data } = await api.get(`${base(ref)}/vetting`);
    return data.data.vetting;
  },

  /** Test mode only: pretend a transporter replied on WhatsApp. */
  async simulateReply(ref, transporterId, text) {
    const { data } = await api.post(`${base(ref)}/simulate-reply`, { transporterId, text });
    return data.data.agent;
  },
};

export default agentService;

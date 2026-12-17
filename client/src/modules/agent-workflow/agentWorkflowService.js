/**
 * Agent workflow API calls (read only; Administrator and Managing Director).
 */
import { api } from '../../services/api';

export const agentWorkflowService = {
  /** { items, counts: { open, closed, all } }  status: 'open' | 'closed' | 'cancelled' | 'all' */
  async list(status = 'all') {
    const { data } = await api.get('/agent-workflow', { params: { status } });
    return data.data;
  },

  /** { requirement, agent, steps, transporters, tripDetails, documents, messages } */
  async get(ref) {
    const { data } = await api.get(`/agent-workflow/${encodeURIComponent(ref)}`);
    return data.data.workflow;
  },
};

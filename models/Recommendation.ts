import { initDB, createModel } from 'lyzr-architect';

let _model: any = null;

export default async function getRecommendationModel() {
  if (!_model) {
    await initDB();
    _model = createModel('Recommendation', {
      run_id: { type: 'String', required: true },
      sku: { type: 'String', default: '' },
      source_node: { type: 'String', default: '' },
      dest_node: { type: 'String', default: '' },
      source_node_name: { type: 'String', default: '' },
      dest_node_name: { type: 'String', default: '' },
      transfer_qty: { type: 'Number', default: 0 },
      dispatch_date: { type: 'String', default: '' },
      arrival_date: { type: 'String', default: '' },
      priority_score: { type: 'Number', default: 0 },
      reasoning: { type: 'String', default: '' },
      status: { type: 'String', default: 'pending' },
      rank: { type: 'Number', default: 0 },
      dest_projected_doh_before: { type: 'Number', default: 0 },
      dest_projected_doh_after: { type: 'Number', default: 0 },
      source_doh_after_transfer: { type: 'Number', default: 0 },
    });
  }
  return _model;
}

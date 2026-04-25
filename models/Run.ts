import { initDB, createModel } from 'lyzr-architect';

let _model: any = null;

export default async function getRunModel() {
  if (!_model) {
    await initDB();
    _model = createModel('Run', {
      run_timestamp: { type: 'Date', default: Date.now },
      input_file_summary: { type: 'String', default: '' },
      total_recommendations: { type: 'Number', default: 0 },
      total_exceptions: { type: 'Number', default: 0 },
      status: { type: 'String', default: 'pending' },
    });
  }
  return _model;
}

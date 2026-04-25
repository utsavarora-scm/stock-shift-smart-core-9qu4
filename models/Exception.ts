import { initDB, createModel } from 'lyzr-architect';

let _model: any = null;

export default async function getExceptionModel() {
  if (!_model) {
    await initDB();
    _model = createModel('Exception', {
      run_id: { type: 'String', required: true },
      exception_type: { type: 'String', default: '' },
      sku: { type: 'String', default: '' },
      node: { type: 'String', default: '' },
      description: { type: 'String', default: '' },
      severity: { type: 'String', default: '' },
      suggested_action: { type: 'String', default: '' },
    });
  }
  return _model;
}

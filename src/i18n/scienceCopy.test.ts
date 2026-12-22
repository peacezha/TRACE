import { describe, expect, it } from 'vitest';
import { WEB_API_SERVICES } from '../../server/webapis/registry';
import { COMPOSITE_BLUEPRINTS } from '../../shared/compositeFigure';
import { translateUiText } from './index';

describe('science interface translations', () => {
  it('renders workflow step references and layout search summaries in English', () => {
    expect(translateUiText('（影响步骤 2、3）', 'en-US')).toBe('(Affected steps: 2, 3)');
    expect(translateUiText('矢量机制图 (3 组件)', 'en-US')).toBe('Vector diagram (3 elements)');
    for (const blueprint of COMPOSITE_BLUEPRINTS) {
      expect(blueprint.titleEn?.trim()).toBeTruthy();
      expect(blueprint.titleEn).not.toMatch(/\p{Script=Han}/u);
    }
  });

  it('covers all built-in service, endpoint and parameter descriptions', () => {
    const labels = WEB_API_SERVICES.flatMap(service => [
      service.name, service.description, service.authNote,
      ...service.endpoints.flatMap(endpoint => [
        endpoint.name, endpoint.description, ...(endpoint.params ?? []).map(param => param.description),
      ]),
    ]);
    expect(labels.filter(label => label && /[\u3400-\u9fff]/.test(translateUiText(label, 'en-US')))).toEqual([]);
  });

  it('covers built-in layouts and keeps interpolated names intact', () => {
    const labels = COMPOSITE_BLUEPRINTS.flatMap(b => [b.summary, b.narrativePattern, ...b.slots.map(s => s.title)]);
    expect(labels.filter(label => /[\u3400-\u9fff]/.test(translateUiText(label, 'en-US')))).toEqual([]);
    expect(translateUiText('读取画板列表失败', 'en-US')).toBe('Could not load the canvas list');
    expect(translateUiText('集群文件不存在或无权读取：/data/水稻.csv', 'en-US')).toBe('Cluster file missing or unreadable: /data/水稻.csv');
    expect(translateUiText('“小麦”在 2 个数据库中命中 3 条记录。', 'en-US')).toContain('“小麦”');
  });
});

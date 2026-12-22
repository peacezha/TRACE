// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { LanguageToggle, LocaleProvider } from '../i18n';
import WebApisPanel from './WebApisPanel';

function makeCatalog() {
  return {
    total: 2,
    categories: {
      'genes-genomes': { count: 1, label: { zh: '基因与基因组', en: 'Genes & Genomes' } },
      proteins: { count: 1, label: { zh: '蛋白与结构', en: 'Proteins & Structures' } },
    },
    probeCache: { at: Date.now(), ttlMs: 600_000 },
    services: [
      {
        id: 'ncbi-eutils',
        name: 'NCBI E-utilities',
        category: 'genes-genomes',
        categoryLabel: { zh: '基因与基因组', en: 'Genes & Genomes' },
        species: ['human', 'rice', 'universal'],
        description: 'NCBI 全系数据库检索与获取接口',
        homepage: 'https://www.ncbi.nlm.nih.gov/',
        docsUrl: 'https://www.ncbi.nlm.nih.gov/books/NBK25501/',
        endpointCount: 1,
        endpoints: [{ id: 'esearch', name: 'ESearch 检索', method: 'GET', path: '/esearch.fcgi' }],
        probe: { ok: true, status: 200, durationMs: 120 },
      },
      {
        id: 'uniprot',
        name: 'UniProt REST',
        category: 'proteins',
        categoryLabel: { zh: '蛋白与结构', en: 'Proteins & Structures' },
        species: ['wheat', 'universal'],
        description: '蛋白序列与注释检索',
        homepage: 'https://www.uniprot.org/',
        docsUrl: 'https://www.uniprot.org/help/api',
        authNote: '高频调用建议带邮箱标识',
        endpointCount: 1,
        endpoints: [{ id: 'search', name: '条目检索', method: 'GET', path: '/uniprotkb/search' }],
        probe: { ok: false, status: 500, error: 'http_server_error: 上游返回 5xx' },
      },
    ],
  };
}

const NCBI_DETAIL = {
  id: 'ncbi-eutils',
  baseUrl: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
  endpoints: [
    {
      id: 'esearch',
      name: 'ESearch 检索',
      method: 'GET',
      path: '/esearch.fcgi',
      description: '按关键词检索某个 NCBI 数据库，返回 UID 列表',
      params: [
        { name: 'db', required: true, description: '数据库名' },
        { name: 'term', required: true, description: '检索式' },
      ],
    },
  ],
  probe: { endpoint: 'esearch', params: { db: 'pubmed', term: 'cancer', retmode: 'json' } },
};

function mockFetch() {
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const respond = (body: unknown, status = 200) =>
      ({ ok: status < 400, status, json: async () => body }) as Response;
    if (url === '/api/webapis') return respond(makeCatalog());
    if (url === '/api/webapis/ncbi-eutils') return respond(NCBI_DETAIL);
    if (url === '/api/webapis/uniprot') {
      return respond({
        id: 'uniprot',
        baseUrl: 'https://rest.uniprot.org',
        endpoints: [
          { id: 'search', name: '条目检索', method: 'GET', path: '/uniprotkb/search', description: '按关键词检索蛋白条目', params: [{ name: 'query', required: true, description: '检索式' }] },
        ],
        probe: { endpoint: 'search', params: { query: 'insulin', size: '1' } },
      });
    }
    if (url === '/api/figure-studio/from-search') return respond({ id: 'fig-search' }, 201);
    if (url === '/api/webapis/invoke') {
      return respond({
        ok: true,
        service: 'ncbi-eutils',
        endpoint: 'esearch',
        url: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed',
        status: 200,
        durationMs: 87,
        contentType: 'application/json',
        data: { esearchresult: { count: '1' } },
        truncated: false,
      });
    }
    if (url === '/api/webapis/federated' && init?.method === 'POST') {
      return respond({
        ok: true,
        query: 'TP53',
        tool: 'all',
        durationMs: 142,
        totalHits: 2,
        sources: [
          { sourceId: 'mygene', sourceName: 'MyGene.info', ok: true, hitCount: 1, durationMs: 65 },
          { sourceId: 'uniprot', sourceName: 'UniProtKB', ok: true, hitCount: 1, durationMs: 77 },
        ],
        facets: {
          databases: [
            { key: 'MyGene.info', count: 1 },
            { key: 'UniProtKB', count: 1 },
          ],
          dataTypes: [
            { key: '基因', count: 1 },
            { key: '蛋白', count: 1 },
          ],
          species: [{ key: 'Homo sapiens', count: 2 }],
        },
        hits: [
          {
            id: 'mygene:7157',
            title: 'TP53',
            subtitle: 'NCBI Gene 7157',
            description: 'tumor protein p53',
            url: 'https://www.ncbi.nlm.nih.gov/gene/7157',
            sourceId: 'mygene',
            sourceName: 'MyGene.info',
            dataType: '基因',
            species: 'Homo sapiens',
            tags: ['protein-coding'],
            raw: { symbol: 'TP53', entrezgene: 7157 },
          },
          {
            id: 'uniprot:P04637',
            title: 'Cellular tumor antigen p53',
            subtitle: 'P04637',
            description: 'Acts as a tumor suppressor in many tumor types.',
            url: 'https://www.uniprot.org/uniprotkb/P04637/entry',
            sourceId: 'uniprot',
            sourceName: 'UniProtKB',
            dataType: '蛋白',
            species: 'Homo sapiens',
            tags: ['P04637'],
            raw: { primaryAccession: 'P04637' },
          },
        ],
      });
    }
    if (url === '/api/webapis/probe' && init?.method === 'POST') {
      return respond({
        ok: true,
        at: Date.now(),
        cached: false,
        total: 2,
        okCount: 2,
        results: [
          { serviceId: 'ncbi-eutils', ok: true, status: 200, durationMs: 100 },
          { serviceId: 'uniprot', ok: true, status: 200, durationMs: 90 },
        ],
      });
    }
    return respond({}, 404);
  });
  vi.stubGlobal('fetch', impl);
  return impl;
}

it('localizes search controls while keeping query and request values unchanged', async () => {
  const requests = mockFetch();
  render(<LocaleProvider><LanguageToggle /><WebApisPanel /></LocaleProvider>);
  await screen.findByText('NCBI E-utilities');
  fireEvent.change(screen.getByLabelText('生信全库联邦检索'), { target: { value: '小麦' } });
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(screen.getByLabelText('Search all biological databases')).toHaveValue('小麦');
  const residual = () => [...document.querySelectorAll('body *:not(script,style)')].flatMap(el =>
    [...[...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent),
      ...['aria-label','title','placeholder'].map(key => el.getAttribute(key))]
      .filter(s => s && /[\u3400-\u9fff]/.test(s) && !s.includes('切换到中文') && s !== '中文'));
  expect([...new Set(residual())]).toEqual([]);
  fireEvent.click(screen.getByTestId('federated-search-submit'));
  await waitFor(() => expect(requests.mock.calls.some(([path, options]) =>
    path === '/api/webapis/federated' && JSON.parse(String(options?.body)).query === '小麦')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
  expect(screen.getByLabelText('生信全库联邦检索')).toHaveValue('小麦');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WebApisPanel 目录渲染', () => {
  it('加载 /api/webapis 后渲染服务卡片、类别 chips（带计数）与缓存探针状态灯', async () => {
    mockFetch();
    render(<WebApisPanel />);

    // 服务卡片与类别标签
    expect(await screen.findByTestId('webapi-card-ncbi-eutils')).toBeInTheDocument();
    expect(screen.getByTestId('webapi-card-uniprot')).toBeInTheDocument();
    expect(screen.getByText('NCBI E-utilities')).toBeInTheDocument();

    // 类别 chips：全部类别 + 各类别计数，且界面完全不包含 askWheat 绑定文案
    expect(screen.getByTestId('webapis-panel').textContent).not.toMatch(/askWheat/i);
    expect(screen.getByRole('button', { name: '全部类别（2）' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '基因与基因组（1）' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '蛋白与结构（1）' })).toBeInTheDocument();
    // 分物种导航栏存在
    expect(screen.getByTestId('webapis-species-bar')).toBeInTheDocument();
    expect(screen.getByTestId('species-chip-rice')).toBeInTheDocument();
    expect(screen.getByTestId('species-chip-wheat')).toBeInTheDocument();

    // 目录携带的缓存探针结果 → 状态灯：ncbi 绿 / uniprot 红（带耗时）
    expect(screen.getByTestId('webapi-status-ncbi-eutils')).toHaveAttribute('data-state', 'ok');
    expect(screen.getByTestId('webapi-status-uniprot')).toHaveAttribute('data-state', 'fail');
    expect(within(screen.getByTestId('webapi-card-ncbi-eutils')).getByText('120ms')).toBeInTheDocument();
    // authNote 小字提示
    expect(screen.getByText('高频调用建议带邮箱标识')).toBeInTheDocument();
  });

  it('搜索框按名称/描述过滤卡片', async () => {
    mockFetch();
    render(<WebApisPanel />);
    await screen.findByTestId('webapi-card-ncbi-eutils');

    fireEvent.change(screen.getByPlaceholderText('搜索物种、数据库或接口...'), { target: { value: 'uniprot' } });
    expect(screen.queryByTestId('webapi-card-ncbi-eutils')).not.toBeInTheDocument();
    expect(screen.getByTestId('webapi-card-uniprot')).toBeInTheDocument();
  });

  it('分物种 chip 与按物种分组视图正常工作', async () => {
    mockFetch();
    render(<WebApisPanel />);
    await screen.findByTestId('webapi-card-ncbi-eutils');

    // 点击「水稻」仅展示带 rice 标记的数据库
    fireEvent.click(screen.getByTestId('species-chip-rice'));
    expect(screen.getByTestId('webapi-card-ncbi-eutils')).toBeInTheDocument();
    expect(screen.queryByTestId('webapi-card-uniprot')).not.toBeInTheDocument();

    // 切回全部物种并开启「按物种分组」视图
    fireEvent.click(screen.getByRole('button', { name: '全部物种（2）' }));
    fireEvent.click(screen.getByTestId('webapis-group-by-species'));
    expect(screen.getByTestId('webapis-grouped-sections')).toBeInTheDocument();
  });

  it('类别 chip 筛选只显示该类服务', async () => {
    mockFetch();
    render(<WebApisPanel />);
    await screen.findByTestId('webapi-card-ncbi-eutils');

    fireEvent.click(screen.getByRole('button', { name: '蛋白与结构（1）' }));
    expect(screen.queryByTestId('webapi-card-ncbi-eutils')).not.toBeInTheDocument();
    expect(screen.getByTestId('webapi-card-uniprot')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '全部类别（2）' }));
    expect(screen.getByTestId('webapi-card-ncbi-eutils')).toBeInTheDocument();
  });
});

describe('WebApisPanel 端点折叠与试一下', () => {
  it('端点列表默认折叠，展开时拉取详情并显示 method/path/描述/参数', async () => {
    const impl = mockFetch();
    render(<WebApisPanel />);
    const card = await screen.findByTestId('webapi-card-ncbi-eutils');

    const toggle = within(card).getByRole('button', { name: /端点（1）/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(card).queryByText('/esearch.fcgi')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // 展开触发详情请求，参数说明来自 /api/webapis/:id
    expect(await within(card).findByText('/esearch.fcgi')).toBeInTheDocument();
    expect(impl.mock.calls.some(call => String(call[0]) === '/api/webapis/ncbi-eutils')).toBe(true);
    expect(within(card).getByText(/按关键词检索某个 NCBI 数据库/)).toBeInTheDocument();
    expect(within(card).getByText(/db（必填）/)).toBeInTheDocument();

    // 再次点击收起
    fireEvent.click(toggle);
    expect(within(card).queryByText('/esearch.fcgi')).not.toBeInTheDocument();
  });

  it('「试一下」用探针默认参数调 invoke，结果（状态码/耗时/JSON）显示在卡片内', async () => {
    const impl = mockFetch();
    render(<WebApisPanel />);
    const card = await screen.findByTestId('webapi-card-ncbi-eutils');

    fireEvent.click(within(card).getByRole('button', { name: /端点（1）/ }));
    const tryButton = await within(card).findByRole('button', { name: '试一下' });
    fireEvent.click(tryButton);

    // invoke 调用带探针默认参数
    await waitFor(() => {
      const invokeCall = impl.mock.calls.find(call => String(call[0]) === '/api/webapis/invoke');
      expect(invokeCall).toBeTruthy();
      const body = JSON.parse(String(invokeCall![1]?.body));
      expect(body).toEqual({ service: 'ncbi-eutils', endpoint: 'esearch', params: { db: 'pubmed', term: 'cancer', retmode: 'json' } });
    });

    // 结果区：默认直接进入结构化可视化（含状态码 / 耗时 / 结构化卡片，而非裸 JSON <pre>）
    const result = await within(card).findByTestId('webapi-try-result-ncbi-eutils-esearch');
    expect(result.textContent).toContain('200');
    expect(result.textContent).toContain('87ms');
    expect(result.textContent).toContain('esearchresult');
    expect(within(result).getByTestId('data-result-visualizer')).toBeInTheDocument();
    expect(result.querySelector('pre')).toBeNull();
  });
});

describe('WebApisPanel 全部测试', () => {
  it('触发全量探针（force），显示 okCount/total 并更新状态灯', async () => {
    const impl = mockFetch();
    render(<WebApisPanel />);
    await screen.findByTestId('webapi-card-ncbi-eutils');
    // uniprot 初始为失败（红）
    expect(screen.getByTestId('webapi-status-uniprot')).toHaveAttribute('data-state', 'fail');

    fireEvent.click(screen.getByRole('button', { name: '全部测试' }));

    // 完成后显示进度汇总
    const status = await screen.findByTestId('webapis-probe-all-status');
    await waitFor(() => expect(status.textContent).toContain('测试完成'));
    expect(status.textContent).toContain('2/2');

    // probe 请求为全量 + force
    const probeCall = impl.mock.calls.find(call => String(call[0]) === '/api/webapis/probe');
    expect(probeCall).toBeTruthy();
    expect(JSON.parse(String(probeCall![1]?.body))).toEqual({ force: true });

    // 最新结果合并进状态灯：uniprot 由红转绿
    expect(screen.getByTestId('webapi-status-uniprot')).toHaveAttribute('data-state', 'ok');
    expect(screen.getByTestId('webapi-status-ncbi-eutils')).toHaveAttribute('data-state', 'ok');
  });
});

describe('WebApisPanel 生信多库可视化检索与自定义参数调试', () => {
  it('联邦检索展示跨库结果分布图、分面筛选侧栏，勾选数据库分面可精确过滤命中条目', async () => {
    const impl = mockFetch();
    render(<WebApisPanel />);
    await screen.findByTestId('webapi-card-ncbi-eutils');

    const hub = screen.getByTestId('bio-federated-hub');
    expect(hub.textContent).not.toContain('仿 askWheat');
    expect(hub.textContent).not.toContain('8 大生信功能集合');
    const searchInput = within(hub).getByLabelText('生信全库联邦检索');
    fireEvent.change(searchInput, { target: { value: 'TP53' } });
    fireEvent.click(within(hub).getByTestId('federated-search-submit'));

    const results = await within(hub).findByTestId('federated-results');
    expect(results.textContent).toContain('各数据库命中分布');
    expect(results.textContent).toContain('tumor protein p53');
    expect(results.textContent).toContain('Cellular tumor antigen p53');
    // 默认展示有机融合知识档案、跨库 ID 贯通桥梁与交互式知识图谱
    expect(within(results).getByTestId('bio-organic-dossier')).toBeInTheDocument();
    expect(within(results).getByTestId('dossier-cross-links').textContent).toContain('NCBI:7157');
    expect(within(results).getByTestId('dossier-cross-links').textContent).toContain('UniProt:P04637');
    expect(within(results).getByTestId('bio-knowledge-graph')).toBeInTheDocument();

    const federatedCall = impl.mock.calls.find(call => String(call[0]) === '/api/webapis/federated');
    expect(federatedCall).toBeTruthy();
    expect(JSON.parse(String(federatedCall![1]?.body))).toEqual({ query: 'TP53', tool: 'all' });

    // 勾选 UniProtKB 分面后仅保留蛋白条目
    const uniprotCheckbox = within(results).getByLabelText(/UniProtKB/);
    fireEvent.click(uniprotCheckbox);
    expect(results.textContent).toContain('Cellular tumor antigen p53');
    expect(results.textContent).not.toContain('tumor protein p53');
  });

  it('按同一筛选结果更新分布、AI 输入和新图稿，不传原始响应', async () => {
    const impl = mockFetch();
    const onOpenFigure = vi.fn();
    const onAskAi = vi.fn();
    render(<WebApisPanel onOpenFigure={onOpenFigure} onAskAi={onAskAi} />);
    await screen.findByTestId('webapi-card-ncbi-eutils');
    const input = screen.getByLabelText('生信全库联邦检索');
    fireEvent.change(input, { target: { value: 'record' } });
    fireEvent.click(screen.getByTestId('federated-search-submit'));
    const results = await screen.findByTestId('federated-results');
    fireEvent.click(within(results).getByLabelText(/UniProtKB/));
    expect(screen.getByTestId('filtered-distribution')).not.toHaveTextContent('MyGene.info');
    fireEvent.change(input, { target: { value: 'unsubmitted change' } });
    fireEvent.click(within(results).getByText('AI 综合研判'));
    expect(onAskAi.mock.calls[0][0]).toContain('筛选保留 1 条');
    expect(onAskAi.mock.calls[0][0]).not.toContain('MyGene.info');
    const plot = within(results).getByText('在绘图工坊制图');
    fireEvent.click(plot);
    fireEvent.click(plot);
    await waitFor(() => expect(onOpenFigure).toHaveBeenCalledWith('fig-search'));
    const imports = impl.mock.calls.filter(([url]) => url === '/api/figure-studio/from-search');
    expect(imports).toHaveLength(1);
    const data = JSON.parse(String(imports[0][1]?.body));
    expect(data).toMatchObject({ query: 'record', totalHits: 2, rows: [{ sourceName: 'UniProtKB' }] });
    expect(data.rows[0]).not.toHaveProperty('raw');
  });

  it('旧检索即使晚于新结果返回也无法回填，支持取消、切回全部物种及卸载', async () => {
    const impl = mockFetch();
    const { unmount } = render(<WebApisPanel />);
    await screen.findByTestId('webapi-card-ncbi-eutils');
    const input = screen.getByLabelText('生信全库联邦检索');
    const submit = screen.getByTestId('federated-search-submit');
    let resolveOld!: (response: Response) => void;
    impl.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveOld = resolve; }));
    fireEvent.change(input, { target: { value: 'slow' } });
    fireEvent.click(submit);
    const oldSignal = impl.mock.calls.at(-1)?.[1]?.signal;
    fireEvent.change(input, { target: { value: 'latest' } });
    fireEvent.click(submit);
    const results = await screen.findByTestId('federated-results');
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => { resolveOld(new Response('{}', { status: 503 })); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(results).toHaveTextContent('latest');
    const scope = within(screen.getByRole('group', { name: '联邦检索目标物种' }));
    fireEvent.click(scope.getByText('小麦/麦类'));
    await screen.findByTestId('federated-results');
    expect(JSON.parse(String(impl.mock.calls.at(-1)?.[1]?.body)).species).toBe('wheat');
    impl.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(scope.getByText('全部物种'));
    const last = impl.mock.calls.at(-1)?.[1];
    expect(JSON.parse(String(last?.body))).not.toHaveProperty('species');
    fireEvent.click(screen.getByText('取消检索'));
    expect(last?.signal?.aborted).toBe(true);
    expect(screen.queryByTestId('federated-results')).toBeNull();
    impl.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(submit);
    unmount();
    expect(impl.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
  });

  it('取消可用性测试，编辑参数时取消旧查询并清除无效输出', async () => {
    const impl = mockFetch();
    render(<WebApisPanel />);
    const card = await screen.findByTestId('webapi-card-ncbi-eutils');
    impl.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(screen.getByText('全部测试'));
    const testing = impl.mock.calls.at(-1)?.[1]?.signal;
    fireEvent.click(screen.getByText('取消测试'));
    expect(testing?.aborted).toBe(true);
    fireEvent.click(within(card).getByRole('button', { name: /端点（1）/ }));
    const term = await within(card).findByPlaceholderText(/^term\*/);
    impl.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(within(card).getByText('试一下'));
    const pending = impl.mock.calls.at(-1)?.[1]?.signal;
    fireEvent.change(term, { target: { value: 'new' } });
    expect(pending?.aborted).toBe(true);
    fireEvent.click(within(card).getByText('试一下'));
    await within(card).findByTestId('webapi-try-result-ncbi-eutils-esearch');
    fireEvent.change(term, { target: { value: 'other' } });
    expect(within(card).queryByTestId('webapi-try-result-ncbi-eutils-esearch')).toBeNull();
  });

  it('区分无响应与无命中，并允许重试原查询', async () => {
    const impl = mockFetch();
    render(<WebApisPanel onOpenFigure={vi.fn()} />);
    await screen.findByTestId('webapi-card-ncbi-eutils');
    impl.mockResolvedValueOnce(new Response(JSON.stringify({
      totalHits: 0, durationMs: 12000, sources: [{ sourceName: 'Archive', sourceId: 'a', hitCount: 0, ok: false }],
      hits: [], facets: { databases: [], species: [], dataTypes: [] },
    })));
    const input = screen.getByLabelText('生信全库联邦检索');
    fireEvent.change(input, { target: { value: 'submitted' } });
    fireEvent.click(screen.getByTestId('federated-search-submit'));
    await screen.findByText(/所有来源都未返回有效响应/);
    expect(screen.getByText('在绘图工坊制图')).toBeDisabled();
    fireEvent.change(input, { target: { value: 'draft' } });
    fireEvent.click(screen.getByText('重新检索'));
    await screen.findByTestId('federated-results');
    expect(JSON.parse(String(impl.mock.calls.at(-1)?.[1]?.body)).query).toBe('submitted');
    expect(screen.getByText('在绘图工坊制图')).toBeEnabled();
  });

  it('卡片端点参数表单支持自定义输入并透传到 /api/webapis/invoke', async () => {
    const impl = mockFetch();
    render(<WebApisPanel />);
    const card = await screen.findByTestId('webapi-card-ncbi-eutils');

    fireEvent.click(within(card).getByRole('button', { name: /端点（1）/ }));
    const termInput = await within(card).findByPlaceholderText(/^term\*/);
    fireEvent.change(termInput, { target: { value: 'TP53' } });
    fireEvent.click(within(card).getByRole('button', { name: '试一下' }));

    await waitFor(() => {
      const invokeCall = impl.mock.calls.find(call => String(call[0]) === '/api/webapis/invoke');
      expect(invokeCall).toBeTruthy();
      expect(JSON.parse(String(invokeCall![1]?.body))).toEqual({
        service: 'ncbi-eutils',
        endpoint: 'esearch',
        params: { db: 'pubmed', term: 'TP53', retmode: 'json' },
      });
    });
  });
});

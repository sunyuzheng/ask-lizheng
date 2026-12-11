// Synthetic, never drawn from any reader's questions. Use with ASK_RIG_OFFLINE=1.
export const fixtureLists = {
  recent: [
    '我做出了几个AI项目，怎么知道自己是真的学会了？',
    '有一个能跑的demo，怎么判断值不值得继续做？',
    '想开始做自媒体，最应该先想清楚什么？',
    '立正说的「良质」是什么意思，和AI有什么关系？',
  ].map((question, index) => ({
    question, public_id: `00000000-0000-4000-8000-00000000000${index}`, revision: 1,
    share_url: `https://ask.lizheng.ai/s/2026-01-01/rig-${index}`, asked_at: `2026-01-01T0${4-index}:00:00Z`,
    summary: '比较目标与实际结果。', topic_label: 'Fixture', topic_question_count: 1, likes: 0,
  })),
  frequent: [], total: 4,
};
export const fixtureAnswer = {
  summary: '先用一个小任务验证判断[S1]。',
  sections: [
    {heading: '先核对条件', body: '比较目标与实际结果。[S1]', kind: 'source', source_ids: ['S1']},
    {heading: '工作与价值', body: '做过哪些尝试，得到什么反馈？[S2]', kind: 'synthesis', source_ids: ['S2']},
  ],
  sources: [
    {id: 'S1', title: 'Fixture video', date: '2026-01-01', source_type: 'video-transcript', data_layer: 'raw',
      url: 'https://example.org/video?t=45', timecode: '00:00:45', speaker_id: 'guest:fixture', speaker_name: 'Synthetic speaker',
      excerpt: '比较目标与实际结果。', reason: '先核对条件'},
    {id: 'S2', title: 'Fixture article', date: '2025-01-01', source_type: 'article', url: 'https://example.org/article',
      excerpt: '做过哪些尝试，得到什么反馈？', reason: '可回到原文核对这部分判断'},
  ],
  editions: {S1: [{title: 'Fixture alternate', platform: 'YouTube', url: 'https://example.org/alternate'}]},
};

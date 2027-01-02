using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Label;
using UVision.Api.Services.Metrics;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 메트릭 집계 순수 함수 단위 테스트(B3) — 카운트·비율·NG recall 라벨조인·degrade 제외·0 분모 null.
/// </summary>
public class MetricsAggregatorTests
{
    private static MetricsRow Row(
        string imageId, Verdict verdict, string? mlLabel, bool agreement, bool requiresReview,
        bool degraded = false) => new()
        {
            ImageId = imageId,
            Timestamp = "2026-06-22T12:00:00.0000000+00:00",
            Verdict = verdict,
            VlmConfidence = 0.9,
            MlLabel = mlLabel,
            MlConfidence = mlLabel is null ? null : 0.9,
            Agreement = degraded ? null : agreement,
            RequiresReview = degraded ? null : requiresReview,
            MlDegraded = degraded,
        };

    private static StoredLabel Label(string imageId, string label) => new()
    {
        ImageId = imageId,
        Label = label,
        Timestamp = "2026-06-22T13:00:00.0000000+00:00",
    };

    private static MetricsRow CountRow(
        string imageId, Verdict? verdict, MetricsCount count, string? origin = null) => new()
        {
            ImageId = imageId,
            Timestamp = "2026-06-22T12:00:00.0000000+00:00",
            Verdict = verdict,
            MlDegraded = false,
            VlmOnly = true,
            Origin = origin,
            Count = count,
        };

    [Fact]
    public void CountingRows_AreCountedApart_AndNeverTouchTheVlmMlAggregates()
    {
        // 같은 날 같은 파일에 VLM 행과 계수 행이 함께 있어도(시나리오 유형을 바꾼 날) VLM 지표는 그대로여야 한다.
        var vlmRows = new[]
        {
            Row("a", Verdict.NG, "ng", agreement: true, requiresReview: false),
            Row("b", Verdict.OK, "ok", agreement: true, requiresReview: false),
        };
        var countRows = new[]
        {
            CountRow("c1", Verdict.NG, new MetricsCount()),
            CountRow("c2", Verdict.OK, new MetricsCount()),
        };
        var labels = new[] { Label("c1", "NG"), Label("a", "NG") }; // 계수 행에 사람 라벨이 붙어도 재현율에 들지 않는다

        var alone = MetricsAggregator.Summarize("demo", "2026-06-22", vlmRows, labels, new AuthorityOptions());
        var mixed = MetricsAggregator.Summarize("demo", "2026-06-22", [.. vlmRows, .. countRows], labels, new AuthorityOptions());

        Assert.Null(alone.Counting);
        Assert.NotNull(mixed.Counting);
        // VLM · ML 쪽은 한 필드도 안 변한다 — 목록 칸은 record 비교가 참조로 견주므로 응답 바이트로 견준다.
        Assert.Equal(
            System.Text.Json.JsonSerializer.Serialize(alone with { Counting = null }),
            System.Text.Json.JsonSerializer.Serialize(mixed with { Counting = null }));
        Assert.Equal(2, mixed.Inspections);
        Assert.Equal(1, mixed.VlmNgHits);
        Assert.Equal(1, mixed.LabeledNg);
    }

    [Fact]
    public void Counting_NgUncertainUnavailableAndDatasetRates()
    {
        var rows = new[]
        {
            CountRow("a", Verdict.OK, new MetricsCount()),
            CountRow("b", Verdict.NG, new MetricsCount()),
            CountRow("c", Verdict.NG, new MetricsCount { Uncertain = true }, origin: CaptureOrigin.Dataset),
            CountRow("d", null, new MetricsCount { Unavailable = true }),
        };

        var c = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions()).Counting!;

        Assert.Equal(3, c.Checked);
        Assert.Equal(1, c.Unavailable);
        Assert.Equal(2, c.Ng);
        Assert.Equal(1, c.Uncertain);
        Assert.Equal(1, c.DatasetChecked);
        Assert.Equal(2.0 / 3, c.NgRate);
        Assert.Equal(1.0 / 3, c.UncertainRate);
        Assert.Equal(1.0 / 4, c.UnavailableRate); // 시도 = 판정 3 + 불능 1
        Assert.Equal(0, c.CompositionChecked);
        Assert.Null(c.MissingRate); // 구성 확인이 없으면 비율은 null — 0 으로 위장하지 않는다
        Assert.Null(c.ExtraRate);
    }

    [Fact]
    public void Counting_Composition_CountsKindsOncePerRow_InNameOrder_AndEmptyArraysStillCountAsAComposition()
    {
        var rows = new[]
        {
            CountRow("a", Verdict.OK, new MetricsCount { Missing = [], Extra = [] }),
            CountRow("b", Verdict.NG, new MetricsCount { Missing = ["scalpel", "forceps"], Extra = [] }),
            CountRow("c", Verdict.NG, new MetricsCount { Missing = ["scalpel", "scalpel"], Extra = ["clamp"] }), // 손상된 중복은 한 건
            CountRow("d", Verdict.OK, new MetricsCount()), // 총 개수 기대 — 구성 확인의 분모에 들지 않는다
        };

        var c = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions()).Counting!;

        Assert.Equal(4, c.Checked);
        Assert.Equal(3, c.CompositionChecked);
        Assert.Equal(2, c.WithMissing);
        Assert.Equal(1, c.WithExtra);
        Assert.Equal(["forceps", "scalpel"], c.MissingByKind.Keys);
        Assert.Equal(1, c.MissingByKind["forceps"]);
        Assert.Equal(2, c.MissingByKind["scalpel"]);
        Assert.Equal(["clamp"], c.ExtraByKind.Keys);
        Assert.Equal(2.0 / 3, c.MissingRate);
        Assert.Equal(1.0 / 3, c.ExtraRate);
    }

    [Fact]
    public void Counting_OnlyUnavailableRows_StillProduceTheBlock_WithNullNgRate()
    {
        var rows = new[] { CountRow("a", null, new MetricsCount { Unavailable = true }) };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions());

        Assert.Equal(0, s.Inspections);
        Assert.Equal(0, s.FailClosed); // VLM 판정 불가가 아니다
        Assert.Equal(1.0, s.Counting!.UnavailableRate);
        Assert.Null(s.Counting.NgRate);
    }

    [Fact]
    public void Empty_YieldsZeroCounts_NullRates()
    {
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], [], new AuthorityOptions());

        Assert.Equal(0, s.Inspections);
        Assert.Null(s.AgreementRate);
        Assert.Null(s.ReviewRate);
        Assert.Null(s.DegradeRate);
        Assert.Null(s.VlmNgRecall);
        Assert.Null(s.MlNgRecall);
    }

    [Fact]
    public void Counts_AgreementsReviewsDegrade()
    {
        var rows = new[]
        {
            Row("a", Verdict.NG, "ng", agreement: true, requiresReview: false),
            Row("b", Verdict.OK, "ng", agreement: false, requiresReview: true),
            Row("c", Verdict.OK, null, agreement: false, requiresReview: false, degraded: true),
        };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions());

        Assert.Equal(3, s.Inspections);
        Assert.Equal(1, s.MlDegraded);
        Assert.Equal(1, s.Agreements);
        Assert.Equal(1, s.ReviewsRequired);
        // 비율 분모 = 비-degrade(2건).
        Assert.Equal(0.5, s.AgreementRate);
        Assert.Equal(0.5, s.ReviewRate);
        Assert.Equal(1.0 / 3.0, s.DegradeRate);
    }

    [Fact]
    public void NgRecall_JoinsLabels_VlmAndMl()
    {
        // 정답 NG 3건: a(VLM NG·ML NG), b(VLM OK 놓침·ML NG), c(VLM NG·ML OK 놓침).
        // 정답 OK 1건: d — recall 분모에 안 듦.
        var rows = new[]
        {
            Row("a", Verdict.NG, "ng", true, false),
            Row("b", Verdict.OK, "ng", false, true),
            Row("c", Verdict.NG, "ok", false, true),
            Row("d", Verdict.OK, "ok", true, false),
        };
        var labels = new[]
        {
            Label("a", "NG"), Label("b", "NG"), Label("c", "NG"), Label("d", "OK"),
        };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, labels, new AuthorityOptions());

        Assert.Equal(4, s.Labeled);
        Assert.Equal(3, s.LabeledNg);
        Assert.Equal(2, s.VlmNgHits);   // a, c
        Assert.Equal(3, s.MlNgScored);  // a, b, c 모두 ml 라벨 존재
        Assert.Equal(2, s.MlNgHits);    // a, b
        Assert.Equal(2.0 / 3.0, s.VlmNgRecall);
        Assert.Equal(2.0 / 3.0, s.MlNgRecall);
    }

    [Fact]
    public void NgRecall_DefectTypes_AllCountAsNg()
    {
        // 유형 시나리오: 정답 scratch(a) · dent(b) · OK(c). ML 이 a 를 dent 로 봐도 «불량을 불량으로» 잡은 것이다.
        var rows = new[]
        {
            Row("a", Verdict.NG, "dent", false, true),
            Row("b", Verdict.OK, "OK", false, true),
            Row("c", Verdict.OK, "OK", true, false),
        };
        var labels = new[] { Label("a", "scratch"), Label("b", "dent"), Label("c", "OK") };
        var typed = UVision.Api.Services.Scenarios.EffectiveScenario.Resolve(new Scenario
        {
            ScenarioId = "t", Name = "t",
            Classes = [new() { Id = "OK", Settleable = true }, new() { Id = "scratch", MustCatch = true }, new() { Id = "dent", MustCatch = true }],
        }, mlEnabled: true);

        var s = MetricsAggregator.Summarize("t", "2026-06-22", rows, labels, new AuthorityOptions(), typed.NgLabelRule);

        Assert.Equal(2, s.LabeledNg);
        Assert.Equal(1, s.VlmNgHits);
        Assert.Equal(1, s.MlNgHits);
    }

    [Fact]
    public void NgRecall_DegradedMl_ExcludedFromMlDenominator()
    {
        // 정답 NG 2건. 하나는 ML degrade(라벨 null) → ML recall 분모 제외(못 본 건 ≠ 틀린 건).
        var rows = new[]
        {
            Row("a", Verdict.NG, "ng", true, false),
            Row("b", Verdict.NG, null, false, false, degraded: true),
        };
        var labels = new[] { Label("a", "NG"), Label("b", "NG") };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, labels, new AuthorityOptions());

        Assert.Equal(2, s.LabeledNg);
        Assert.Equal(2, s.VlmNgHits);   // VLM 은 둘 다 NG
        Assert.Equal(1.0, s.VlmNgRecall);
        Assert.Equal(1, s.MlNgScored);  // a 만(b 는 degrade)
        Assert.Equal(1, s.MlNgHits);
        Assert.Equal(1.0, s.MlNgRecall);
    }

    private static StoredLabel LearnLabel(string imageId, string label, string auditStatus = LabelAuditStatus.Unaudited) => new()
    {
        ImageId = imageId,
        Label = label,
        Timestamp = "2026-06-22T13:00:00.0000000+00:00",
        History = [new LabelEvent { Label = label, By = "dev", At = "2026-06-22T13:00:00.0000000+00:00", Mode = LabelMode.Label, Stream = LabelStream.Learn }],
        Audit = new LabelAudit { Status = auditStatus },
    };

    [Fact]
    public void LearnStreamLabels_AreNotReadByRecallOrAuditCounts()
    {
        // 측정용 NG 2건(a, b)과 학습용 NG 2건(c, d) — 학습용은 어려운 사례가 농축된 표본이라 재현율의 분모에 들면 안 된다.
        var rows = new[]
        {
            Row("a", Verdict.NG, "ng", true, false),
            Row("b", Verdict.NG, "ng", true, false),
            Row("c", Verdict.OK, "ok", true, false),
            Row("d", Verdict.OK, "ok", true, false),
        };
        var labels = new[]
        {
            Label("a", "NG"), Label("b", "NG"),
            LearnLabel("c", "NG", LabelAuditStatus.Conflicted), LearnLabel("d", "NG", LabelAuditStatus.Consistent),
        };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, labels, new AuthorityOptions());

        Assert.Equal(2, s.Labeled);
        Assert.Equal(2, s.LabeledNg);
        Assert.Equal(1.0, s.VlmNgRecall);       // 학습용 c, d 의 놓침이 섞였다면 0.5
        Assert.Equal(0, s.LabelConflictsOpen);  // 학습용 라벨의 감사 상태는 일관성 집계에 안 든다
        Assert.Equal(0, s.LabelConsistent);
    }

    [Fact]
    public void LabelWithoutStream_IsReadAsMeasure()
    {
        // 표식이 없는 라벨(이전 사이드카 · 운영 화면의 라벨)은 측정용으로 읽힌다 — 기존 동작 보존.
        var rows = new[] { Row("a", Verdict.NG, "ng", true, false) };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [Label("a", "NG")], new AuthorityOptions());

        Assert.Equal(1, s.LabeledNg);
    }

    [Fact]
    public void NgRecall_NoLabeledNg_NullRecall()
    {
        var rows = new[] { Row("a", Verdict.NG, "ng", true, false) };
        var labels = new[] { Label("a", "OK") }; // 정답이 OK 뿐 → NG recall 분모 0.

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, labels, new AuthorityOptions());

        Assert.Equal(1, s.Labeled);
        Assert.Equal(0, s.LabeledNg);
        Assert.Null(s.VlmNgRecall);
        Assert.Null(s.MlNgRecall);
    }

    [Fact]
    public void LabelMatch_IsCaseInsensitive()
    {
        // 라벨 "ng"(소문자)·ML "NG"(대문자)라도 일치 비교(DualCheckEvaluator 규약과 동일).
        var rows = new[] { Row("a", Verdict.NG, "NG", true, false) };
        var labels = new[] { Label("a", "ng") };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, labels, new AuthorityOptions());

        Assert.Equal(1, s.LabeledNg);
        Assert.Equal(1.0, s.VlmNgRecall);
        Assert.Equal(1.0, s.MlNgRecall);
    }

    [Fact]
    public void UnlabeledRows_NotCountedAsLabeled()
    {
        var rows = new[]
        {
            Row("a", Verdict.NG, "ng", true, false),
            Row("b", Verdict.NG, "ng", true, false),
        };
        var labels = new[] { Label("a", "NG") }; // b 는 미라벨.

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, labels, new AuthorityOptions());

        Assert.Equal(2, s.Inspections);
        Assert.Equal(1, s.Labeled);
        Assert.Equal(1, s.LabeledNg);
    }

    // --- fail-closed posture 집계 (③.5 E2) ---

    private static MetricsRow FailClosedRow(string id) => new()
    {
        ImageId = id, Timestamp = "t", Verdict = null, VlmConfidence = null,
        Posture = MetricsRow.PostureFailClosed, MlDegraded = false,
    };

    private static MetricsRow OkRow(string id) => new()
    {
        ImageId = id, Timestamp = "t", Verdict = Verdict.OK, VlmConfidence = 0.9,
        MlLabel = "ok", MlConfidence = 0.9, Agreement = true, RequiresReview = false,
        MlDegraded = false,
    };

    [Fact]
    public void FailClosed_CountedSeparately_InspectionsExcludeThem()
    {
        var rows = new[] { OkRow("a"), OkRow("b"), FailClosedRow("c") };
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions());

        Assert.Equal(2, s.Inspections);      // 비-fail-closed 만
        Assert.Equal(1, s.FailClosed);
        Assert.Equal(2, s.Agreements);       // fail-closed 는 agreement 집계 제외
        Assert.Equal(1.0 / 3.0, s.FailClosedRate); // 1 / (2+1) 총 시도
    }

    [Fact]
    public void FailClosedRate_Null_WhenNoAttempts()
    {
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], [], new AuthorityOptions());
        Assert.Equal(0, s.FailClosed);
        Assert.Null(s.FailClosedRate);
    }

    [Fact]
    public void LegacyRow_NullPosture_TreatedAsNonFailClosed()
    {
        // posture 없는 구 행(OkRow 는 Posture 미설정 → null) 은 inspections 에 포함.
        var rows = new[] { OkRow("a") };
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions());
        Assert.Equal(1, s.Inspections);
        Assert.Equal(0, s.FailClosed);
    }

    // --- 라벨 일관성 집계 (C1) ---

    private static StoredLabel Labeled(string id, string label, string? auditStatus) => new()
    {
        ImageId = id, Label = label, Timestamp = "t",
        Audit = new LabelAudit { Status = auditStatus ?? LabelAuditStatus.Unaudited },
    };

    [Fact]
    public void Consistency_CountsAuditedAndRate_FlagOnly()
    {
        var labels = new[]
        {
            Labeled("a", "NG", LabelAuditStatus.Consistent),
            Labeled("b", "NG", LabelAuditStatus.Conflicted),
            Labeled("c", "OK", LabelAuditStatus.Resolved),
            Labeled("d", "OK", LabelAuditStatus.Unaudited), // 미감사 — audited 제외
        };
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions());

        Assert.Equal(3, s.Audited);              // consistent+conflicted+resolved
        Assert.Equal(1, s.LabelConsistent);
        Assert.Equal(1, s.LabelConflictsOpen);   // 미해소 충돌만
        Assert.Equal(1.0 / 3.0, s.LabelConsistencyRate); // 1 / 3
    }

    [Fact]
    public void ConsistencyRate_Null_WhenNothingAudited()
    {
        var labels = new[] { Labeled("a", "NG", LabelAuditStatus.Unaudited) };
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions());
        Assert.Equal(0, s.Audited);
        Assert.Null(s.LabelConsistencyRate); // 분모 0 → null(0% 위장 금지)
    }

    // --- 오라클↔사람 불일치 집계 (④-B 후속 — 계통편향 flag-only) ---

    private static StoredLabel WithOracle(string id, string? operativeLabel, string oracleOpinion)
    {
        var history = new List<LabelEvent>();
        if (operativeLabel is not null)
            history.Add(new LabelEvent { Label = operativeLabel, By = "dev", At = "t1", Mode = LabelMode.Label });
        history.Add(new LabelEvent { Label = oracleOpinion, By = "oracle", At = "t2", Mode = LabelMode.Oracle });
        return new StoredLabel { ImageId = id, Label = operativeLabel, Timestamp = "t", History = history };
    }

    [Fact]
    public void Oracle_CountsConflictsAndRate_FlagOnly()
    {
        // 계통편향 신호: 오라클(독립 2차의견)이 사람 operative 라벨과 얼마나 불일치하는가.
        var labels = new[]
        {
            WithOracle("a", "OK", "OK"),  // 일치
            WithOracle("b", "OK", "NG"),  // 불일치 — 사람 누락 의심
            WithOracle("c", "NG", "ng"),  // 일치(대소문자 무시 — 코드베이스 규약)
        };
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions());

        Assert.Equal(3, s.OracleEvaluated);
        Assert.Equal(1, s.OracleConflicts);
        Assert.Equal(2.0 / 3.0, s.OracleConsistencyRate);
    }

    [Fact]
    public void Oracle_OnlyOpinion_NoOperative_NotEvaluated()
    {
        // oracle-only(사람 미라벨) — operative 없으니 비교 불가(분모 제외).
        var labels = new[] { WithOracle("a", null, "NG") };
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions());

        Assert.Equal(0, s.OracleEvaluated);
        Assert.Null(s.OracleConsistencyRate); // 분모 0 → null(0% 위장 금지)
    }

    [Fact]
    public void Oracle_NoOpinion_NotEvaluated()
    {
        // 사람 라벨만, 오라클 소견 없음 — 비교 대상 아님.
        var labels = new[] { Label("a", "NG") };
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions());

        Assert.Equal(0, s.OracleEvaluated);
        Assert.Equal(0, s.OracleConflicts);
        Assert.Null(s.OracleConsistencyRate);
    }

    // --- 오라클 스윕 커버리지/백로그 (④-B 후속 — 호출율 축) ---

    [Fact]
    public void Oracle_Coverage_PendingAndRate()
    {
        // requires_review 3건: a 오라클 처리됨(소견 존재), b·c 미처리(스윕 백로그). d 는 검토 아님.
        var rows = new[]
        {
            Row("a", Verdict.NG, "ok", agreement: false, requiresReview: true),
            Row("b", Verdict.NG, "ok", agreement: false, requiresReview: true),
            Row("c", Verdict.NG, "ok", agreement: false, requiresReview: true),
            Row("d", Verdict.OK, "ok", agreement: true, requiresReview: false),
        };
        var labels = new[] { WithOracle("a", null, "NG") }; // a 만 오라클 소견 있음
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, labels, new AuthorityOptions());

        Assert.Equal(3, s.ReviewsRequired);
        Assert.Equal(2, s.OraclePending);              // b, c (미처리 백로그)
        Assert.Equal(1.0 / 3.0, s.OracleCoverageRate); // 1 covered / 3 review
    }

    [Fact]
    public void Oracle_Coverage_NullRate_WhenNoReviews()
    {
        var rows = new[] { Row("a", Verdict.OK, "ok", true, false) }; // 검토 0건
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions());

        Assert.Equal(0, s.OraclePending);
        Assert.Null(s.OracleCoverageRate); // 분모 0 → null
    }

    [Fact]
    public void Oracle_Coverage_DegradedReview_NotCounted()
    {
        // degrade 행은 requires_review=null → 검토/커버리지 분모 제외(못 본 건 ≠ 검토 대상).
        var rows = new[] { Row("a", Verdict.NG, null, false, false, degraded: true) };
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions());

        Assert.Equal(0, s.ReviewsRequired);
        Assert.Equal(0, s.OraclePending);
        Assert.Null(s.OracleCoverageRate);
    }

    // --- 격상 자격 신호(A1) ---

    // 격상 자격 시험용 — 정상으로 라벨된 사진 count 건. falseAlarms 건은 ML 이 NG 로 몬다(오경보).
    private static void AddOkRows(List<MetricsRow> rows, List<StoredLabel> labels, int count, int falseAlarms = 0)
    {
        for (int i = 0; i < count; i++)
        {
            var id = $"ok{i}";
            var fa = i < falseAlarms;
            rows.Add(new MetricsRow { ImageId = id, Timestamp = "t", Verdict = Verdict.OK,
                MlLabel = fa ? "NG" : "OK", MlConfidence = 0.9, MlNgScore = fa ? 0.9 : 0.1, Agreement = !fa, RequiresReview = fa, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = id, Label = "OK", Timestamp = "t" });
        }
    }

    [Fact]
    public void PromotionEligible_TrueWhenAllConditionsMet()
    {
        var rows = new List<MetricsRow>();
        var labels = new List<StoredLabel>();
        for (int i = 0; i < 60; i++)
        {
            var id = $"img{i}";
            // 모두 NG 라벨, VLM·ML 둘 다 NG 적중, 일치 → ml_ng_recall=1, vlm=1, agreement=1
            rows.Add(new MetricsRow { ImageId = id, Timestamp = "t", Verdict = Verdict.NG,
                MlLabel = "NG", MlConfidence = 0.9, MlNgScore = 0.9, Agreement = true, RequiresReview = false, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = id, Label = "NG", Timestamp = "t" });
        }
        AddOkRows(rows, labels, 30);
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());
        Assert.True(s.PromotionEligible);
    }

    [Fact]
    public void PromotionEligible_FalseWhenTheMlFlagsTooManyGoodPhotos_EvenAtPerfectRecall()
    {
        // 재현율 1.0 · VLM 과 일치율 높음이어도 정상의 30 % 를 불량으로 모는 ML 은 적격이 아니다.
        var rows = new List<MetricsRow>();
        var labels = new List<StoredLabel>();
        for (int i = 0; i < 60; i++)
        {
            var id = $"img{i}";
            rows.Add(new MetricsRow { ImageId = id, Timestamp = "t", Verdict = Verdict.NG,
                MlLabel = "NG", MlConfidence = 0.9, MlNgScore = 0.9, Agreement = true, RequiresReview = false, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = id, Label = "NG", Timestamp = "t" });
        }
        AddOkRows(rows, labels, 100, falseAlarms: 30);
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());
        Assert.Equal(1.0, s.MlNgRecall);
        Assert.Equal(0.3, s.MlFalseAlarmRate);
        Assert.False(s.PromotionEligible);
    }

    [Fact]
    public void PromotionEligible_NullWhenTooFewGoodPhotosWereScored_SoNoFalseAlarmRateCanBeClaimed()
    {
        var rows = new List<MetricsRow>();
        var labels = new List<StoredLabel>();
        for (int i = 0; i < 60; i++)
        {
            var id = $"img{i}";
            rows.Add(new MetricsRow { ImageId = id, Timestamp = "t", Verdict = Verdict.NG,
                MlLabel = "NG", MlConfidence = 0.9, MlNgScore = 0.9, Agreement = true, RequiresReview = false, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = id, Label = "NG", Timestamp = "t" });
        }
        AddOkRows(rows, labels, 5);   // MinOkSamples(30) 미만
        Assert.Null(MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions()).PromotionEligible);
    }

    [Fact]
    public void PromotionEligible_FalseWhenWindowMet_ButConditionsUnmet()
    {
        // 표본 충분·계산 가능하나 ML recall 이 VLM 미만 → 명시 false(null 아님 — 데이터는 있는데 조건 미달).
        var rows = new List<MetricsRow>();
        var labels = new List<StoredLabel>();
        for (int i = 0; i < 60; i++)
        {
            var id = $"img{i}";
            // 정답 NG. VLM 은 NG 적중(recall 1.0), ML 은 OK 놓침(recall 0.0) → ml < vlm.
            rows.Add(new MetricsRow { ImageId = id, Timestamp = "t", Verdict = Verdict.NG,
                MlLabel = "OK", MlConfidence = 0.9, MlNgScore = 0.1, Agreement = false, RequiresReview = true, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = id, Label = "NG", Timestamp = "t" });
        }
        AddOkRows(rows, labels, 30);
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());
        Assert.False(s.PromotionEligible);  // null 아님 — 표본 충분(60≥50)·계산 가능·조건 미달
        Assert.Equal(0.0, s.MlNgRecall);
        Assert.Equal(1.0, s.VlmNgRecall);
    }

    [Fact]
    public void FalseAlarms_CountOnlyHumanOkLabels_ForVlmAndMl()
    {
        // 정답 OK 4건: VLM 이 NG 로 부른 것 1건, ML 이 NG 로 부른 것 2건, ML degrade 1건(분모에서 제외).
        var rows = new List<MetricsRow>
        {
            Row("a", Verdict.OK, "OK", agreement: true, requiresReview: false),
            Row("b", Verdict.NG, "NG", agreement: true, requiresReview: false),
            Row("c", Verdict.OK, "NG", agreement: false, requiresReview: true),
            Row("d", Verdict.OK, null, agreement: true, requiresReview: false, degraded: true),
            Row("e", Verdict.NG, "NG", agreement: true, requiresReview: false),   // 정답 NG — 오경보가 아니다
        };
        var labels = new List<StoredLabel> { Label("a", "OK"), Label("b", "OK"), Label("c", "OK"), Label("d", "OK"), Label("e", "NG") };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", rows, labels, new AuthorityOptions());

        Assert.Equal(4, s.LabeledOk);
        Assert.Equal(1, s.VlmFalseAlarms);
        Assert.Equal(0.25, s.VlmFalseAlarmRate);
        Assert.Equal(3, s.MlOkScored);
        Assert.Equal(2, s.MlFalseAlarms);
        Assert.Equal(2.0 / 3.0, s.MlFalseAlarmRate!.Value, 9);
    }

    [Fact]
    public void FalseAlarmRates_AreNullWithoutHumanOkLabels()
    {
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], [], new AuthorityOptions());

        Assert.Null(s.VlmFalseAlarmRate);
        Assert.Null(s.MlFalseAlarmRate);
        Assert.Equal(0, s.LabeledOk);
    }

    // --- 감사의 양성/음성별 일치 (κ 패러독스 보완) ---

    /// <summary>처음 라벨 → 블라인드 재라벨 순서의 history 를 가진 라벨 한 건. <paramref name="resolution"/> 이 있으면 충돌 해소 라벨과 그 뒤 재감사를 덧붙인다.</summary>
    private static StoredLabel AuditedPair(string id, string first, string reLabel, string? stream = null, string? resolution = null)
    {
        var history = new List<LabelEvent>
        {
            new() { Label = first, By = "dev", At = "t1", Mode = LabelMode.Label, Stream = stream },
            new() { Label = reLabel, By = "dev2", At = "t2", Mode = LabelMode.Audit },
        };
        if (resolution is not null)
        {
            history.Add(new LabelEvent { Label = resolution, By = "dev", At = "t3", Mode = LabelMode.Label, Stream = stream });
            history.Add(new LabelEvent { Label = resolution, By = "dev2", At = "t4", Mode = LabelMode.Audit });
        }
        return new StoredLabel
        {
            ImageId = id, Label = resolution ?? first, Timestamp = "t", History = history,
            Audit = new LabelAudit { Status = first == reLabel ? LabelAuditStatus.Consistent : LabelAuditStatus.Conflicted },
        };
    }

    [Fact]
    public void AuditAgreement_SplitsByDefectSide_WithSpecificAgreement()
    {
        var labels = new[]
        {
            AuditedPair("a", "NG", "NG"), AuditedPair("b", "NG", "OK"), AuditedPair("c", "OK", "NG"),
            AuditedPair("d", "OK", "OK"), AuditedPair("e", "OK", "OK"),
        };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions());

        Assert.Equal((1, 1, 1, 2), (s.AuditNgNg, s.AuditNgOk, s.AuditOkNg, s.AuditOkOk));
        Assert.Equal(0.5, s.AuditPositiveAgreement);                       // 2·1 / (2·1 + 2)
        Assert.Equal(2.0 / 3.0, s.AuditNegativeAgreement!.Value, 9);       // 2·2 / (2·2 + 2)
    }

    [Fact]
    public void AuditAgreement_RareDefects_ShowLowPositiveAgreementBehindHighOverallAgreement()
    {
        // 정상 95 건은 모두 일치, 불량 5 건은 단 한 건도 일치하지 않는다 — 전체 일치율은 95 % 인데 불량 일치는 0 이다.
        var labels = new List<StoredLabel>();
        for (var i = 0; i < 95; i++) labels.Add(AuditedPair($"ok{i}", "OK", "OK"));
        for (var i = 0; i < 3; i++) labels.Add(AuditedPair($"ng{i}", "NG", "OK"));
        for (var i = 0; i < 2; i++) labels.Add(AuditedPair($"fa{i}", "OK", "NG"));

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions());

        Assert.Equal(0.95, s.LabelConsistencyRate);
        Assert.Equal(0.0, s.AuditPositiveAgreement);
        Assert.True(s.AuditNegativeAgreement > 0.97);
    }

    [Fact]
    public void AuditAgreement_ReadsOnlyTheFirstReLabel_AndSkipsLearnStream()
    {
        var labels = new[]
        {
            // 첫 재라벨은 (NG, OK) — 해소된 뒤의 재감사 (OK, OK) 는 세지 않는다.
            AuditedPair("a", "NG", "OK", resolution: "OK"),
            // 학습용 출제로 모은 라벨은 측정이 읽지 않는다.
            AuditedPair("b", "NG", "NG", stream: LabelStream.Learn),
        };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions());

        Assert.Equal((0, 1, 0, 0), (s.AuditNgNg, s.AuditNgOk, s.AuditOkNg, s.AuditOkOk));
    }

    [Fact]
    public void AuditAgreement_IsNullWithoutPairs()
    {
        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], [Label("a", "NG")], new AuthorityOptions());

        Assert.Equal(0, s.AuditNgNg + s.AuditNgOk + s.AuditOkNg + s.AuditOkOk);
        Assert.Null(s.AuditPositiveAgreement);
        Assert.Null(s.AuditNegativeAgreement);
    }

    [Fact]
    public void AuditAgreement_UsesTheScenariosDefectSide_ForMultiClassLabels()
    {
        // 불량 유형을 나누는 시나리오 — 모든 유형이 불량 쪽이라 유형이 달라도 «둘 다 불량» 으로 센다.
        var labels = new[] { AuditedPair("a", "scratch", "dent"), AuditedPair("b", "ok", "ok") };

        var s = MetricsAggregator.Summarize("demo", "2026-06-22", [], labels, new AuthorityOptions(), label => label != "ok");

        Assert.Equal((1, 0, 0, 1), (s.AuditNgNg, s.AuditNgOk, s.AuditOkNg, s.AuditOkOk));
        Assert.Equal(1.0, s.AuditPositiveAgreement);
    }

    [Fact]
    public void PromotionEligible_NullWhenNgSamplesTooFew_EvenIfWindowMet()
    {
        // 검사 60건이지만 사람 라벨 NG 는 1건 — ML 이 맞히고 VLM 이 놓쳐 점추정은 1.0 대 0.0 이어도 true 가 아니라 null.
        var rows = new List<MetricsRow>();
        var labels = new List<StoredLabel>();
        for (int i = 0; i < 60; i++)
        {
            var id = $"img{i}";
            bool ng = i == 0;
            rows.Add(new MetricsRow { ImageId = id, Timestamp = "t", Verdict = Verdict.OK, // VLM 은 놓침
                MlLabel = ng ? "NG" : "OK", MlConfidence = 0.9, MlNgScore = ng ? 0.9 : 0.1, Agreement = !ng, RequiresReview = ng, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = id, Label = ng ? "NG" : "OK", Timestamp = "t" });
        }
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());
        Assert.Equal(1, s.LabeledNg);
        Assert.Equal(1.0, s.MlNgRecall);
        Assert.Null(s.PromotionEligible); // labeled_ng(1) < MinNgSamples(59) — 1/1 을 «준비됨» 으로 읽지 않는다
    }

    [Fact]
    public void PromotionEligible_NgFloorFollowsOption()
    {
        // 같은 데이터(NG 3건)라도 설치가 하한을 낮추면 판정이 난다 — 하한은 옵션이다. 다만 3건이 받칠 수 있는 재현율은 0.37 까지라,
        // 건수만 낮추고 «95 % 를 잡는다» 를 그대로 주장할 수는 없다.
        var rows = new List<MetricsRow>();
        var labels = new List<StoredLabel>();
        for (int i = 0; i < 60; i++)
        {
            var id = $"img{i}";
            bool ng = i < 3;
            rows.Add(new MetricsRow { ImageId = id, Timestamp = "t", Verdict = ng ? Verdict.NG : Verdict.OK,
                MlLabel = ng ? "NG" : "OK", MlConfidence = 0.9, MlNgScore = ng ? 0.9 : 0.1, Agreement = true, RequiresReview = false, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = id, Label = ng ? "NG" : "OK", Timestamp = "t" });
        }
        Assert.Null(MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions()).PromotionEligible);
        Assert.Null(MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions { MinNgSamples = 3 }).PromotionEligible);
        Assert.True(MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions { MinNgSamples = 3, RecallFloor = 0.3 }).PromotionEligible);
    }

    [Fact]
    public void PromotionEligible_NullWhenWindowTooSmall()
    {
        var rows = new List<MetricsRow>
        {
            new() { ImageId = "a", Timestamp = "t", Verdict = Verdict.NG, MlLabel = "NG",
                MlConfidence = 0.9, MlNgScore = 0.9, Agreement = true, RequiresReview = false, MlDegraded = false },
        };
        var labels = new List<StoredLabel> { new() { ImageId = "a", Label = "NG", Timestamp = "t" } };
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());
        Assert.Null(s.PromotionEligible); // inspections(1) < MinWindow(50)
    }

    // --- 격상 신호의 재현율 항 = 정상 오경보를 고정한 값 ---

    // 라벨 NG 60건 · 정상 30건 — VLM 은 전부 맞히고(재현율 1.0), ML 점수는 인자로 정한다. argmax 라벨은 점수와 따로 줄 수 있다.
    private static (List<MetricsRow> Rows, List<StoredLabel> Labels) ScoredWindow(
        Func<int, (string Label, double? Score)> ng, Func<int, (string Label, double? Score)> ok)
    {
        var rows = new List<MetricsRow>();
        var labels = new List<StoredLabel>();
        for (int i = 0; i < 60; i++)
        {
            var (label, score) = ng(i);
            rows.Add(new MetricsRow { ImageId = $"ng{i}", Timestamp = "t", Verdict = Verdict.NG,
                MlLabel = label, MlConfidence = 0.9, MlNgScore = score, Agreement = true, RequiresReview = false, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = $"ng{i}", Label = "NG", Timestamp = "t" });
        }
        for (int i = 0; i < 30; i++)
        {
            var (label, score) = ok(i);
            rows.Add(new MetricsRow { ImageId = $"ok{i}", Timestamp = "t", Verdict = Verdict.OK,
                MlLabel = label, MlConfidence = 0.9, MlNgScore = score, Agreement = true, RequiresReview = false, MlDegraded = false });
            labels.Add(new StoredLabel { ImageId = $"ok{i}", Label = "OK", Timestamp = "t" });
        }
        return (rows, labels);
    }

    [Fact]
    public void PromotionEligible_IsFalse_WhenTheRankingIsPerfectButTheAnswersLetDefectsThrough()
    {
        // 순위는 완벽(불량 점수 0.6 > 정상 0.1)인데 모델의 argmax 문턱이 높아 불량을 모두 OK 로 가른다 — 한 작동점의 재현율은 0 이다.
        var (rows, labels) = ScoredWindow(_ => ("OK", 0.6), _ => ("OK", 0.1));
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());

        Assert.Equal(0.0, s.MlNgRecall);
        Assert.Equal(1.0, s.MlAuroc);
        Assert.Equal(1.0, s.MlRecallAtFar);
        Assert.Equal(60, s.MlRankedNg);
        Assert.Equal(30, s.MlRankedOk);
        // 점수 순서만 보면 적격이지만, 맡긴 뒤의 판정은 이 모델이 실제로 내는 답이다 — 불량을 모두 놓치는 모델을 적격이라 하지 않는다.
        Assert.False(s.PromotionEligible);
    }

    [Fact]
    public void PromotionEligible_IsFalse_WhenTheArgmaxCatchesEveryDefectButTheRankingCannotSeparateThem()
    {
        // argmax 재현율은 1.0 이지만 불량 점수와 정상 점수가 같다(전부 동점) — 오경보를 묶으면 한 장도 못 잡는다. 동점은 통과로 센다.
        var (rows, labels) = ScoredWindow(_ => ("NG", 0.5), _ => ("OK", 0.5));
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());

        Assert.Equal(1.0, s.MlNgRecall);
        Assert.Equal(0.5, s.MlAuroc);
        Assert.Equal(0.0, s.MlRecallAtFar);
        Assert.False(s.PromotionEligible);
    }

    [Fact]
    public void PromotionEligible_IsNull_WhenOnlyRowsWithoutAScoreExist_ButEveryOtherCountIsEnough()
    {
        // 점수 필드가 생기기 전의 옛 행 — 라벨 · 일치 · 오경보는 충분하지만 순위를 잴 수 없으므로 «적격» 도 «부적격» 도 말하지 않는다.
        var (rows, labels) = ScoredWindow(_ => ("NG", null), _ => ("OK", null));
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());

        Assert.Null(s.PromotionEligible);
        Assert.Null(s.MlAuroc);
        Assert.Null(s.MlRecallAtFar);
        Assert.Null(s.MlRankedNg);
        Assert.Null(s.MlRankedOk);
        Assert.Equal(1.0, s.MlNgRecall); // 기존 지표는 그대로
    }

    [Fact]
    public void PromotionEligible_IsNull_UntilTheScoredRowsThemselvesReachTheSampleFloor()
    {
        // 라벨 NG 60건 중 점수가 있는 것은 10건 — 라벨 하한(59)은 넘었어도 순위 표본이 모자란다.
        var (rows, labels) = ScoredWindow(i => ("NG", i < 10 ? 0.9 : null), _ => ("OK", 0.1));
        var s = MetricsAggregator.Summarize("demo", "2026-06-23", rows, labels, new AuthorityOptions());

        Assert.Equal(10, s.MlRankedNg);
        Assert.Equal(1.0, s.MlAuroc); // 지표는 있는 만큼 보인다 — 신호만 보류
        Assert.Null(s.PromotionEligible);
    }
}

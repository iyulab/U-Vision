using System.Net;
using HoneAI;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Mloop;

namespace UVision.Api.Services.Training;

/// <summary>레지스트리의 어느 판이든 지정해 사진을 물어보는 경계 — 판정 경로(<see cref="Ml.IMlClassifier"/>)는 늘 쓰는 판 하나만 부른다.</summary>
public interface IVersionPredictor
{
    /// <summary>겨룰 수 없는 까닭(<c>off</c> · <c>simulated</c>) — 겨룰 수 있으면 null.</summary>
    string? Unavailable { get; }

    /// <summary>사진마다 그 판의 답(예측 클래스) — 읽지 못한 사진은 null. 닿지 못하면 <see cref="InvalidOperationException"/>.</summary>
    Task<IReadOnlyList<string?>> PredictAsync(
        ModelVersionManifest version, IReadOnlyList<ReadOnlyMemory<byte>> images, CancellationToken ct);
}

/// <summary>물어볼 실제 모델이 없는 설치.</summary>
public sealed class UnavailableVersionPredictor(string why) : IVersionPredictor
{
    public string? Unavailable => why;

    public Task<IReadOnlyList<string?>> PredictAsync(
        ModelVersionManifest version, IReadOnlyList<ReadOnlyMemory<byte>> images, CancellationToken ct) =>
        throw new InvalidOperationException("겨룰 모델이 없다");
}

/// <summary><c>mloop serve</c> 의 <c>POST /predict?name=&amp;experiment=</c> — 승격하지 않은 실험도 답한다.</summary>
public sealed class MloopVersionPredictor(IMLoopClient client) : IVersionPredictor
{
    public string? Unavailable => null;

    public async Task<IReadOnlyList<string?>> PredictAsync(
        ModelVersionManifest version, IReadOnlyList<ReadOnlyMemory<byte>> images, CancellationToken ct)
    {
        try
        {
            return await AskAsync(version, images, ct);
        }
        catch (MLoopClientException ex) when (IsAboutTheImages(ex) && images.Count > 1)
        {
            // 한 장 때문에 묶음 전체가 거절됐을 수 있다 — 한 장씩 물어 그 사진만 뺀다.
            var answers = new List<string?>();
            foreach (var image in images)
                answers.AddRange(await PredictAsync(version, [image], ct));
            return answers;
        }
        catch (MLoopClientException ex) when (IsAboutTheImages(ex))
        {
            return [null];
        }
        catch (MLoopClientException ex)
        {
            throw new InvalidOperationException(MloopModelTrainer.Scrub(ex.Message), ex);
        }
    }

    private static bool IsAboutTheImages(MLoopClientException ex) =>
        ex.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge;

    private async Task<IReadOnlyList<string?>> AskAsync(
        ModelVersionManifest version, IReadOnlyList<ReadOnlyMemory<byte>> images, CancellationToken ct)
    {
        var predictions = await client.PredictImagesAsync(
            new MLoopImagePredictionRequest([.. images], version.ModelName) { Experiment = version.Experiment }, ct);
        if (predictions.Count != images.Count)
            throw new InvalidOperationException($"사진 {images.Count}장을 물었는데 답이 {predictions.Count}개다");
        return [.. predictions.Select(p => p.Value.Outputs.GetValueOrDefault("predictedLabel") as string)];
    }
}

public static class VersionPredictorFactory
{
    /// <summary>후보를 만드는 학습기와 답하는 전용 ML 이 모두 mloop 일 때만 겨룬다 — 모의 판의 답은 사진을 읽은 것이 아니다.</summary>
    public static IVersionPredictor Create(TrainingOptions training, MlOptions ml)
    {
        if (training.DuelMinPhotos < 1)
            throw new ArgumentException("UVision:Training:DuelMinPhotos 는 1 이상이어야 합니다");
        if (!(training.DuelMargin is >= 0 and < 1))
            throw new ArgumentException("UVision:Training:DuelMargin 은 0 이상 1 미만이어야 합니다");

        if (training.AutoSwapHoldAfterRollbacks < 0)
            throw new ArgumentException("UVision:Training:AutoSwapHoldAfterRollbacks 는 0 이상이어야 합니다");

        string trainer = training.Provider.ToLowerInvariant(), judge = ml.Provider.ToLowerInvariant();
        if (trainer == "none" || judge == "none") return new UnavailableVersionPredictor(DuelStates.Off);
        if (trainer == "mock" || judge == "mock") return new UnavailableVersionPredictor(DuelStates.Simulated);
        // 판정이 부르는 그 서버에 묻는다 — 승격하면 실제로 답할 모델끼리 겨룬다. 여러 장을 한 번에 물으므로 시간 제한은 학습 쪽 값을 쓴다.
        return new MloopVersionPredictor(MloopClient.Create(ml.Endpoint, training.TimeoutSeconds, ml.Token));
    }
}

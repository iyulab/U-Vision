using System.Reflection;

namespace UVision.Api;

/// <summary>도는 엔진의 판 — 이 패키지의 <c>Version</c>. 빌드가 덧붙이는 커밋 표지(<c>+…</c>)는 뺀다.</summary>
internal static class EngineVersion
{
    public static string? Current { get; } = typeof(EngineVersion).Assembly
        .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0];
}

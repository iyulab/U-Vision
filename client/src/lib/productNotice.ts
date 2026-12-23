/** 이 제품의 소스 — 고친 판을 배포하면 고친 소스의 주소로 바꾼다(AGPL 제13조). */
const REPOSITORY = 'https://github.com/iyulab/U-Vision'

/** 도는 판의 소스 주소. 게시된 판(x.y.z)이면 그 태그, 판을 모르거나 게시되지 않은 빌드면 리포 첫 화면. */
export function sourceUrl(version?: string | null): string {
  return version && /^\d+\.\d+\.\d+$/.test(version) ? `${REPOSITORY}/tree/v${version}` : REPOSITORY
}

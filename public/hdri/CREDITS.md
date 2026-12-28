# HDRI 출처와 라이선스

Poly Haven이 퍼블릭 도메인(CC0)으로 공개한 HDRI 한 장만 싣는다.

| 파일 | 원본 에셋 | 작성자 | 원본 페이지 | 라이선스 |
| --- | --- | --- | --- | --- |
| `dusk_1k.hdr` | Venice Sunset (1K, Radiance HDR) | Greg Zaal | https://polyhaven.com/a/venice_sunset | CC0 1.0 (퍼블릭 도메인) |

- 라이선스 안내: https://polyhaven.com/license · https://creativecommons.org/publicdomain/zero/1.0/
- 원본 파일의 내용은 고치지 않았고 이름만 바꾸어 함께 싣는다(1,397,783바이트). 같은 파일을 싣고 있는 three.js 공식 저장소의 예제 텍스처(`examples/textures/equirectangular/venice_sunset_1k.hdr`)에서 받았다.
- 게임은 이 파일을 같은 출처(`/hdri/dusk_1k.hdr`)에서만 읽는다. 런타임에 외부로 나가는 요청은 없다.
- 하늘의 색과 빛만 쓴다. 땅과 건물, 사람이 찍힌 부분은 셰이더가 건너뛰므로 화면에 나오지 않는다.

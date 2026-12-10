# SkinTokens / TokenRig

Optional original skin-weight model pack from QtMeshEditor 3.77.0. This pack is
separate from the compact application and is downloaded only by an explicit
install action or the developer fetch script.

- SkinTokens code: VAST-AI-Research, copyright 2025, MIT. Original repository
  <https://github.com/VAST-AI-Research/SkinTokens>, inspected revision
  `273b691d35989d71cd17ff2895fdc735097b92d1`.
- Original trained weights: <https://huggingface.co/VAST-AI/SkinTokens>, model
  card revision `79736cad0fd84de384d5eede659b4ebd24effe33`, explicitly declares
  `license: mit`. The model card is preserved here. No separate weight licence
  text was substituted for that declaration.
- Qwen3-0.6B autoregressive backbone: Qwen team / Alibaba Cloud, Apache-2.0.
  The original licence is copied from
  <https://huggingface.co/Qwen/Qwen3-0.6B/blob/c1899de289a04d12100db370d81485cdf75e47ca/LICENSE>.
- QtMeshEditor's ONNX conversion and C++ predictor: Fernando Tonon and
  contributors, MIT. Original source and licence are preserved in
  `native/skintokens/vendor/QtMeshEditor`. The adapter removes Qt file/network
  plumbing; numerical prediction code remains the tagged source.
- Converted model publisher:
  <https://huggingface.co/fernandotonon/QtMeshEditor-models/tree/7cd04bae7aa3121f44f98b0fc710f483e3457aa9/skintokens>.
  The exact converted files, sizes and SHA-256 values are pinned in
  `models/skintokens/manifest-pinned.json`. No weights have been modified.

The model's source card credits 3DShape2VecSet and Michelangelo as components of
the shape encoder. QtMeshEditor records its converted SkinTokens release as
MIT with the Apache-2.0 Qwen backbone in `THIRD_PARTY_AI_MODELS.md`.

Retain this notice, `SkinTokens-LICENSE.txt`, `SkinTokens-MODEL-CARD.md`,
`Qwen3-LICENSE.txt` and QtMeshEditor's MIT licence when redistributing the pack.
`provenance.json` records the URLs, sizes and hashes of these original documents.

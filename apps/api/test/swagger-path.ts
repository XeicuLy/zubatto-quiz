/** Swagger UI の経路。本番のバンドルにこの文字列がないことを、test/bundle/production-bundle.test.ts で確かめる */
// Swagger UI は外部の CDN のスクリプトを読むので、回答者の秘密がある本番のオリジンでは動かさない
export const SWAGGER_UI_PATH = '/api/docs';

const axios = require('axios');
const { createAppError } = require('../../utils/appError');
const logger = require('../../utils/logger');
const { getCorrelationId } = require('../../middleware/requestContext');
const {
  isObject,
  isPlainObject,
  compactWhitespace,
  trimTrailingSlash
} = require('./helpers');

const DEFAULT_TIMEOUT_MS = 30000;
const DASHBOARD_CHAT_COLUMNS_TO_ANSWER = ['chunk'];
const RAG_INTERNAL_API_KEY_HEADER = 'X-Internal-API-Key';

class ChatRagClientMethods {
  logAiRequest(level, entry) {
    if (process.env.AI_REQUEST_LOGS === 'off') {
      return;
    }

    const logEntry = Object.fromEntries(
      Object.entries(entry).filter(([, value]) => value !== undefined && value !== null && value !== '')
    );
    if (level === 'warn') {
      logger.warn(logEntry, '[ai]');
    } else {
      logger.info(logEntry, '[ai]');
    }
  }

  normalizeRagBaseUrl(value) {
    const raw = compactWhitespace(value);
    if (!raw) {
      throw createAppError('rag_base_url is required', {
        statusCode: 400,
        code: 'RAG_PROXY_BASE_URL_NOT_ALLOWED'
      });
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(raw);
    } catch {
      throw createAppError('rag_base_url must be a valid absolute URL', {
        statusCode: 400,
        code: 'RAG_PROXY_BASE_URL_NOT_ALLOWED'
      });
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw createAppError('rag_base_url must use http or https', {
        statusCode: 400,
        code: 'RAG_PROXY_BASE_URL_NOT_ALLOWED'
      });
    }

    const pathname =
      parsedUrl.pathname && parsedUrl.pathname !== '/' ? trimTrailingSlash(parsedUrl.pathname) : '';

    return trimTrailingSlash(`${parsedUrl.protocol}//${parsedUrl.host}${pathname}`);
  }

  getAllowedRagBaseUrls() {
    const raw =
      process.env.RAG_PROXY_ALLOWED_BASE_URLS || 'http://127.0.0.1:8000,http://localhost:8000';

    return new Set(
      raw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => {
          try {
            return this.normalizeRagBaseUrl(item);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
    );
  }

  assertAllowedRagBaseUrl(value) {
    const normalizedBaseUrl = this.normalizeRagBaseUrl(value);
    const allowlist = this.getAllowedRagBaseUrls();

    if (!allowlist.has(normalizedBaseUrl)) {
      throw createAppError('Configured RAG base URL is not in the allowed proxy list', {
        statusCode: 400,
        code: 'RAG_PROXY_BASE_URL_NOT_ALLOWED'
      });
    }

    return normalizedBaseUrl;
  }

  resolveRagRequestBaseUrl(value) {
    const normalizedBaseUrl = this.assertAllowedRagBaseUrl(value);
    const internalOverride = compactWhitespace(process.env.RAG_PROXY_INTERNAL_BASE_URL || '');

    if (!internalOverride) {
      return normalizedBaseUrl;
    }

    return this.normalizeRagBaseUrl(internalOverride);
  }

  isRagInternalApiKeyRequired() {
    const rawValue = compactWhitespace(process.env.RAG_REQUIRE_INTERNAL_API_KEY || 'true')
      .toLowerCase();
    return !['0', 'false', 'no', 'off'].includes(rawValue);
  }

  getRagInternalApiKey() {
    const internalApiKey = compactWhitespace(process.env.RAG_INTERNAL_API_KEY || '');

    if (!internalApiKey && this.isRagInternalApiKeyRequired()) {
      throw createAppError('RAG internal authentication is not configured.', {
        statusCode: 503,
        code: 'RAG_INTERNAL_AUTH_NOT_CONFIGURED'
      });
    }

    return internalApiKey || null;
  }

  buildRagRequestHeaders(headers = {}) {
    const nextHeaders = { ...headers };
    const internalApiKey = this.getRagInternalApiKey();
    const correlationId = getCorrelationId();

    if (internalApiKey) {
      for (const headerName of Object.keys(nextHeaders)) {
        if (headerName.toLowerCase() === RAG_INTERNAL_API_KEY_HEADER.toLowerCase()) {
          delete nextHeaders[headerName];
        }
      }
      nextHeaders[RAG_INTERNAL_API_KEY_HEADER] = internalApiKey;
    }
    if (correlationId) {
      nextHeaders['X-Correlation-ID'] = correlationId;
    }

    return nextHeaders;
  }

  getRagErrorDetail(error) {
    const responseData = error.response?.data;
    if (isPlainObject(responseData) && typeof responseData.detail === 'string') {
      return responseData.detail;
    }
    if (Array.isArray(responseData?.detail)) {
      return JSON.stringify(responseData.detail);
    }
    return error.message;
  }

  async callRagEndpoint(config, path, options = {}) {
    const baseUrl = this.resolveRagRequestBaseUrl(config.rag_base_url);
    const requestUrl = `${baseUrl}${path}`;
    const method = String(options.method || 'GET').toUpperCase();
    const startedAt = process.hrtime.bigint();
    const target = `${method} ${path}`;

    try {
      const response = await axios.request({
        url: requestUrl,
        method,
        data: options.data,
        params: options.params,
        timeout: options.timeout || config.timeout_ms || DEFAULT_TIMEOUT_MS,
        headers: this.buildRagRequestHeaders(options.headers || {})
      });

      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      this.logAiRequest('info', {
        target,
        status: response.status,
        duration_ms: Number(durationMs.toFixed(1))
      });

      return response.data;
    } catch (error) {
      if (error.code === 'RAG_PROXY_BASE_URL_NOT_ALLOWED') {
        throw error;
      }

      if (axios.isAxiosError(error)) {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
        this.logAiRequest('warn', {
          target,
          status: error.response?.status || 'network',
          duration_ms: Number(durationMs.toFixed(1)),
          code: error.code || 'RAG_BACKEND_ERROR'
        });

        if (error.code === 'ECONNREFUSED') {
          throw createAppError('Unable to connect to the RAG backend service.', {
            statusCode: 502,
            code: 'RAG_BACKEND_UNAVAILABLE'
          });
        }

        if (error.code === 'ECONNABORTED') {
          throw createAppError('RAG backend request timed out', {
            statusCode: 504,
            code: 'RAG_BACKEND_TIMEOUT'
          });
        }

        const upstreamStatus = error.response?.status || null;
        const detail = this.getRagErrorDetail(error);
        throw createAppError(detail || 'Failed to fetch a response from the RAG backend', {
          statusCode: upstreamStatus && upstreamStatus >= 400 && upstreamStatus < 500 ? upstreamStatus : 502,
          code: 'RAG_BACKEND_ERROR'
        });
      }

      if (error.statusCode && error.code) {
        throw error;
      }

      throw createAppError('Failed to fetch a response from the RAG backend', {
        statusCode: 502,
        code: 'RAG_BACKEND_ERROR'
      });
    }
  }

  async callGlobalRagEndpoint(path, options = {}) {
    const config = await this.resolveGlobalRuntimeConfig();
    return this.callRagEndpoint(config, path, options);
  }

  async callRagQuery(config, content) {
    try {
      const payload = await this.callRagEndpoint(
        config,
        `/collections/${encodeURIComponent(config.collection_name)}/query`,
        {
          method: 'POST',
          data: {
            query: content,
            columns_to_answer: config.columns_to_answer?.length
              ? config.columns_to_answer
              : [...DASHBOARD_CHAT_COLUMNS_TO_ANSWER],
            number_docs_retrieval: config.number_docs_retrieval
          },
          headers: {
            'Content-Type': 'application/json'
          }
        }
      );

      const responsePayload = isObject(payload) ? payload : {};
      const rawAnswer = responsePayload.answer || responsePayload.retrieved_data || '';
      const answer = String(rawAnswer).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (!answer) {
        throw createAppError('RAG backend returned an empty answer', {
          statusCode: 502,
          code: 'CHAT_SEND_FAILED'
        });
      }

      return {
        answer,
        rag_response: responsePayload
      };
    } catch (error) {
      if (error.code === 'RAG_PROXY_BASE_URL_NOT_ALLOWED') {
        throw error;
      }

      if (error.code === 'RAG_BACKEND_ERROR' || error.code === 'RAG_BACKEND_TIMEOUT' || error.code === 'RAG_BACKEND_UNAVAILABLE') {
        throw createAppError(error.message, {
          statusCode: error.statusCode,
          code: 'CHAT_SEND_FAILED'
        });
      }

      if (axios.isAxiosError(error)) {
        if (error.code === 'ECONNREFUSED') {
          throw createAppError('Unable to connect to the RAG backend service.', {
            statusCode: 502,
            code: 'CHAT_SEND_FAILED'
          });
        }

        if (error.code === 'ECONNABORTED') {
          throw createAppError('RAG backend request timed out', {
            statusCode: 504,
            code: 'CHAT_SEND_FAILED'
          });
        }

        const responseData = error.response?.data;
        const detail =
          isPlainObject(responseData) && typeof responseData.detail === 'string' ?
            responseData.detail :
            Array.isArray(responseData?.detail) ?
              JSON.stringify(responseData.detail) :
              error.message;
        const upstreamStatus = error.response?.status || null;

        if (upstreamStatus === 400 || upstreamStatus === 422) {
          throw createAppError(detail || 'Invalid request sent to the RAG backend', {
            statusCode: 400,
            code: 'CHAT_SEND_FAILED'
          });
        }

        if (upstreamStatus === 404) {
          throw createAppError(
            `AI collection "${config.collection_name}" was not found in the RAG backend.`,
            {
              statusCode: 502,
              code: 'CHAT_SEND_FAILED'
            }
          );
        }

        if (upstreamStatus === 429) {
          throw createAppError('RAG backend is busy. Please try again shortly.', {
            statusCode: 503,
            code: 'CHAT_SEND_FAILED'
          });
        }

        throw createAppError(detail || 'Failed to fetch a response from the RAG backend', {
          statusCode: upstreamStatus && upstreamStatus >= 500 ? 502 : 500,
          code: 'CHAT_SEND_FAILED'
        });
      }

      if (error.statusCode && error.code) {
        throw error;
      }

      throw createAppError('Failed to fetch a response from the RAG backend', {
        statusCode: 502,
        code: 'CHAT_SEND_FAILED'
      });
    }
  }

  async callRagRecommendation(config, path, payload) {
    try {
      const response = await this.callRagEndpoint(config, path, {
        method: 'POST',
        data: payload,
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (!isPlainObject(response)) {
        throw createAppError('RAG backend returned an invalid response', {
          statusCode: 502,
          code: 'CHAT_SEND_FAILED'
        });
      }

      return response;
    } catch (error) {
      if (error.code === 'RAG_PROXY_BASE_URL_NOT_ALLOWED') {
        throw error;
      }

      if (error.code === 'RAG_BACKEND_ERROR' || error.code === 'RAG_BACKEND_TIMEOUT' || error.code === 'RAG_BACKEND_UNAVAILABLE') {
        throw createAppError(error.message, {
          statusCode: error.statusCode,
          code: 'CHAT_SEND_FAILED'
        });
      }

      if (axios.isAxiosError(error)) {
        if (error.code === 'ECONNREFUSED') {
          throw createAppError('Unable to connect to the RAG backend service.', {
            statusCode: 502,
            code: 'CHAT_SEND_FAILED'
          });
        }

        if (error.code === 'ECONNABORTED') {
          throw createAppError('RAG backend request timed out', {
            statusCode: 504,
            code: 'CHAT_SEND_FAILED'
          });
        }

        const responseData = error.response?.data;
        const detail =
          isPlainObject(responseData) && typeof responseData.detail === 'string' ?
            responseData.detail :
            Array.isArray(responseData?.detail) ?
              JSON.stringify(responseData.detail) :
              error.message;
        const upstreamStatus = error.response?.status || null;

        if (upstreamStatus === 400 || upstreamStatus === 422) {
          throw createAppError(detail || 'Invalid request sent to the RAG backend', {
            statusCode: 400,
            code: 'CHAT_SEND_FAILED'
          });
        }

        if (upstreamStatus === 404) {
          throw createAppError(detail || 'Requested AI context was not found in the RAG backend.', {
            statusCode: 502,
            code: 'CHAT_SEND_FAILED'
          });
        }

        if (upstreamStatus === 429) {
          throw createAppError('RAG backend is busy. Please try again shortly.', {
            statusCode: 503,
            code: 'CHAT_SEND_FAILED'
          });
        }

        throw createAppError(detail || 'Failed to fetch a response from the RAG backend', {
          statusCode: upstreamStatus && upstreamStatus >= 500 ? 502 : 500,
          code: 'CHAT_SEND_FAILED'
        });
      }

      if (error.statusCode && error.code) {
        throw error;
      }

      throw createAppError('Failed to fetch a response from the RAG backend', {
        statusCode: 502,
        code: 'CHAT_SEND_FAILED'
      });
    }
  }
}

module.exports = ChatRagClientMethods.prototype;

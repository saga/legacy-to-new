#include <tree_sitter/parser.h>
#include <stdbool.h>
#include <stdint.h>

enum TokenType {
  FIXED_FORMAT_PREFIX,
  FIXED_COMMENT_LINE,
};

void *tree_sitter_cobol_external_scanner_create(void) { return NULL; }
void tree_sitter_cobol_external_scanner_destroy(void *payload) { (void)payload; }
unsigned tree_sitter_cobol_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}
void tree_sitter_cobol_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

/*
 * 固定格式记录的前六列为序列区，第七列为指示区。
 * 仅在行首且前六列均为数字或空格时识别，避免误吞自由格式源码。
 */
bool tree_sitter_cobol_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid_symbols
) {
  (void)payload;

  if (lexer->get_column(lexer) != 0) return false;
  if (!valid_symbols[FIXED_FORMAT_PREFIX] && !valid_symbols[FIXED_COMMENT_LINE]) return false;

  for (unsigned i = 0; i < 6; i++) {
    int32_t c = lexer->lookahead;
    if (c != ' ' && (c < '0' || c > '9')) return false;
    lexer->advance(lexer, false);
  }

  int32_t indicator = lexer->lookahead;
  if (valid_symbols[FIXED_COMMENT_LINE] && (indicator == '*' || indicator == '/')) {
    lexer->advance(lexer, false);
    while (lexer->lookahead != 0 && lexer->lookahead != '\\n') {
      lexer->advance(lexer, false);
    }
    lexer->mark_end(lexer);
    lexer->result_symbol = FIXED_COMMENT_LINE;
    return true;
  }

  if (valid_symbols[FIXED_FORMAT_PREFIX] &&
      (indicator == ' ' || indicator == '-' || indicator == 'D' || indicator == 'd')) {
    lexer->advance(lexer, false);
    lexer->mark_end(lexer);
    lexer->result_symbol = FIXED_FORMAT_PREFIX;
    return true;
  }

  return false;
}

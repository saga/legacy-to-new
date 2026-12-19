[
  "IDENTIFICATION" "ENVIRONMENT" "DATA" "PROCEDURE" "DIVISION"
  "SECTION" "PROGRAM-ID" "COPY" "REPLACING" "REPLACE"
  "MOVE" "TO" "IF" "ELSE" "END-IF" "EVALUATE" "WHEN"
  "PERFORM" "THRU" "CALL" "USING" "RETURNING" "GO" "DISPLAY"
  "ACCEPT" "COMPUTE" "INITIALIZE" "SET" "STRING" "UNSTRING"
  "INSPECT" "READ" "WRITE" "OPEN" "CLOSE" "DELETE" "REWRITE"
  "STOP" "RUN" "EXEC" "END-EXEC" "PIC" "PICTURE" "VALUE"
  "USAGE" "REDEFINES" "OCCURS" "DEPENDING" "INDEXED" "BY"
] @keyword

(level_number) @number
(integer) @number
(picture_string) @type
(identifier) @variable
(paragraph_name) @function
(literal) @string
[(inline_comment) (fixed_comment_line)] @comment
